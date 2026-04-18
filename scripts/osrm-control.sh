#!/usr/bin/env bash
# OSRM instance lifecycle helper.
# Usage:
#   ./osrm-control.sh status     — show instance state + preprocess progress
#   ./osrm-control.sh stop       — stop the EC2 instance (keeps EBS data)
#   ./osrm-control.sh start      — start it back up
#   ./osrm-control.sh logs       — tail cloud-init / user-data output
#   ./osrm-control.sh probe      — curl /route on the live OSRM endpoint

set -euo pipefail
if [ -f "$(dirname "$0")/../.env.local" ]; then
  set -a; source "$(dirname "$0")/../.env.local"; set +a
fi

: "${AWS_REGION:?AWS_REGION not set}"
: "${OSRM_INSTANCE_ID:?OSRM_INSTANCE_ID not set}"

cmd="${1:-status}"

case "$cmd" in
  status)
    aws ec2 describe-instances --instance-ids "$OSRM_INSTANCE_ID" --region "$AWS_REGION" \
      --query 'Reservations[0].Instances[0].[InstanceId,State.Name,PublicIpAddress,InstanceType]' \
      --output table
    ;;
  stop)
    aws ec2 stop-instances --instance-ids "$OSRM_INSTANCE_ID" --region "$AWS_REGION"
    echo "stopping $OSRM_INSTANCE_ID — EBS data retained; EIP stays attached."
    ;;
  start)
    aws ec2 start-instances --instance-ids "$OSRM_INSTANCE_ID" --region "$AWS_REGION"
    echo "starting $OSRM_INSTANCE_ID — OSRM auto-boots via systemd; ~60-120s until /route responds."
    ;;
  logs)
    cid=$(aws ssm send-command --instance-ids "$OSRM_INSTANCE_ID" --region "$AWS_REGION" \
      --document-name AWS-RunShellScript \
      --parameters 'commands=["tail -n 100 /var/log/cloud-init-output.log 2>/dev/null; echo ---READY---; test -f /data/READY && echo READY || echo NOT_READY"]' \
      --query 'Command.CommandId' --output text)
    sleep 3
    aws ssm get-command-invocation --command-id "$cid" --instance-id "$OSRM_INSTANCE_ID" --region "$AWS_REGION" --query StandardOutputContent --output text
    ;;
  probe)
    BASE="${OSRM_BASE_URL:-http://$(aws ec2 describe-instances --instance-ids $OSRM_INSTANCE_ID --region $AWS_REGION --query 'Reservations[0].Instances[0].PublicIpAddress' --output text):5000}"
    echo "probing $BASE/route/v1/driving/-96.84,32.81;-96.80,32.78"
    curl -sS "$BASE/route/v1/driving/-96.84,32.81;-96.80,32.78?overview=false" | head -c 400
    echo
    ;;
  *)
    echo "usage: $0 {status|stop|start|logs|probe}"
    exit 1
    ;;
esac
