import { Stack, type StackProps, CfnOutput, Tags } from "aws-cdk-lib";
import {
  Vpc,
  SecurityGroup,
  Peer,
  Port,
  Instance,
  InstanceType,
  MachineImage,
  AmazonLinuxCpuType,
  AmazonLinuxGeneration,
  BlockDeviceVolume,
  EbsDeviceVolumeType,
  UserData,
  SubnetType,
  CfnEIP,
  CfnEIPAssociation,
} from "aws-cdk-lib/aws-ec2";
import { Role, ServicePrincipal, ManagedPolicy } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

// OSRM on EC2 Graviton per Triaggent.md L544:
//   "Deploy OSRM on AWS EC2 ARM Graviton instance with OSM North America extract"
// Stack provisions a c7g.4xlarge (16 vCPU / 32 GiB) with 300 GiB gp3, user-data
// that installs Docker, pulls osrm/osrm-backend (arm64), downloads the latest
// north-america PBF from Geofabrik, runs extract/partition/customize (MLD),
// and serves osrm-routed on :5000 as a systemd unit.
//
// Steady-state serving only needs ~8-16 GiB RAM so we can right-size to
// c7g.xlarge post-preprocess via the AWS console. Left at c7g.4xlarge here
// for a first-pass deploy.

export class OsrmStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const vpc = Vpc.fromLookup(this, "DefaultVpc", { isDefault: true });

    const sg = new SecurityGroup(this, "OsrmSg", {
      vpc,
      description: "Triaggent OSRM - allow OSRM HTTP (5000); shell via SSM only",
      allowAllOutbound: true,
    });
    // Only public port exposed is OSRM's HTTP interface.
    // API Gateway + Lambda will call this from the internet. Restricted in
    // Hour 17-20 with Cloudflare WAF + IP-allowlist when we harden.
    sg.addIngressRule(Peer.anyIpv4(), Port.tcp(5000), "OSRM HTTP");

    const role = new Role(this, "OsrmInstanceRole", {
      assumedBy: new ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"),
      ],
    });

    const userData = UserData.forLinux();
    userData.addCommands(
      "set -euxo pipefail",
      "dnf update -y",
      "dnf install -y docker wget tar gzip",
      "systemctl enable --now docker",
      "usermod -aG docker ec2-user",
      "mkdir -p /data && cd /data",
      // Download North America extract (~13 GiB)
      "wget --quiet --tries=3 https://download.geofabrik.de/north-america-latest.osm.pbf",
      // Preprocessing pipeline (MLD algorithm). Each step can take ~45-60min on c7g.4xlarge.
      "docker run --rm -v /data:/data ghcr.io/project-osrm/osrm-backend osrm-extract -p /opt/car.lua /data/north-america-latest.osm.pbf 2>&1 | tee /data/extract.log",
      "docker run --rm -v /data:/data ghcr.io/project-osrm/osrm-backend osrm-partition /data/north-america-latest.osrm 2>&1 | tee /data/partition.log",
      "docker run --rm -v /data:/data ghcr.io/project-osrm/osrm-backend osrm-customize /data/north-america-latest.osrm 2>&1 | tee /data/customize.log",
      // Systemd unit so OSRM survives reboots
      `cat > /etc/systemd/system/osrm.service <<'EOF'
[Unit]
Description=OSRM routed
After=docker.service
Requires=docker.service

[Service]
Restart=always
RestartSec=5
ExecStartPre=-/usr/bin/docker rm -f osrm
ExecStart=/usr/bin/docker run --rm --name osrm -p 5000:5000 -v /data:/data ghcr.io/project-osrm/osrm-backend osrm-routed --algorithm mld --max-matching-size 5000 --max-viaroute-size 5000 /data/north-america-latest.osrm
ExecStop=/usr/bin/docker stop osrm

[Install]
WantedBy=multi-user.target
EOF`,
      "systemctl daemon-reload",
      "systemctl enable --now osrm",
      "echo 'OSRM deploy complete' > /data/READY",
    );

    const instance = new Instance(this, "OsrmNode", {
      vpc,
      vpcSubnets: { subnetType: SubnetType.PUBLIC },
      instanceType: new InstanceType("c7g.4xlarge"),
      machineImage: MachineImage.latestAmazonLinux2023({ cpuType: AmazonLinuxCpuType.ARM_64 }),
      securityGroup: sg,
      role,
      userData,
      blockDevices: [
        {
          deviceName: "/dev/xvda",
          volume: BlockDeviceVolume.ebs(300, { deleteOnTermination: true, volumeType: EbsDeviceVolumeType.GP3 }),
        },
      ],
    });
    Tags.of(instance).add("Project", "Triaggent");
    Tags.of(instance).add("Component", "osrm");

    const eip = new CfnEIP(this, "OsrmEip", { domain: "vpc" });
    new CfnEIPAssociation(this, "OsrmEipAssoc", {
      eip: eip.ref,
      instanceId: instance.instanceId,
    });

    new CfnOutput(this, "OsrmInstanceId", { value: instance.instanceId });
    new CfnOutput(this, "OsrmPublicIp", { value: eip.ref });
    new CfnOutput(this, "OsrmBaseUrl", { value: `http://${eip.ref}:5000` });
  }
}
