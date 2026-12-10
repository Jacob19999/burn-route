import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  ClinicalGraphEdge,
  ClinicalGraphNode,
  CorpusPassage,
} from "./types.js";

export interface NeighborEntry {
  passage_id: string;
  doc_id: string;
  score: number;
}

export interface CorpusIndex {
  corpusDir: string;
  corpusVersion: string;
  corpusSha256: string;
  graphSchema: string;
  graphStats: {
    node_count: number;
    edge_count: number;
    verified_triple_mentions: number;
    rejected_ungrounded_triples: number;
  };
  passages: CorpusPassage[];
  passageById: Map<string, CorpusPassage>;
  nodesById: Map<string, ClinicalGraphNode>;
  edges: ClinicalGraphEdge[];
  edgesByNodeId: Map<string, ClinicalGraphEdge[]>;
  edgesByPassageId: Map<string, ClinicalGraphEdge[]>;
  edgesByRelation: Map<string, ClinicalGraphEdge[]>;
  neighborsByPassageId: Map<string, NeighborEntry[]>;
  bm25Search: (query: string, topK?: number) => Array<{ passage: CorpusPassage; score: number }>;
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "into", "can", "may", "will", "all",
  "any", "per", "use", "used", "using", "patient", "patients", "burn", "burns",
]);

export function tokenizeClinical(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9%./_-]*/g) ?? [];
  const out: string[] = [];
  for (const tok of raw) {
    const cleaned = tok.replace(/^[._/-]+|[.,;:!?()[\]"'/-]+$/g, "");
    if (cleaned.length < 2 || STOPWORDS.has(cleaned)) continue;
    out.push(cleaned);
  }
  return out;
}

export function resolveCorpusDir(): string {
  const candidates = [
    process.env.TRIAGGENT_CORPUS_DIR,
    path.resolve(process.cwd(), "data/clinical-corpus"),
    path.resolve(process.cwd(), "../../data/clinical-corpus"),
    path.resolve(process.cwd(), "../data/clinical-corpus"),
    path.resolve(process.cwd(), "../../../data/clinical-corpus"),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    const p = path.join(dir, "processed", "passages.jsonl");
    if (fs.existsSync(p)) {
      return dir;
    }
  }
  throw new Error(
    `Unable to locate data/clinical-corpus/processed/passages.jsonl from cwd=${process.cwd()}`,
  );
}

let _cachedIndex: CorpusIndex | null = null;

export function getCorpusIndex(): CorpusIndex {
  if (_cachedIndex) return _cachedIndex;

  const corpusDir = resolveCorpusDir();
  const passagesPath = path.join(corpusDir, "processed", "passages.jsonl");
  const graphPath = path.join(corpusDir, "graph", "clinical_graph.v1.json");
  const neighborsPath = path.join(corpusDir, "graph", "passage_neighbors.v1.json");

  const passagesBuf = fs.readFileSync(passagesPath);
  const corpusSha256 = crypto.createHash("sha256").update(passagesBuf).digest("hex");

  const passages: CorpusPassage[] = [];
  const passageById = new Map<string, CorpusPassage>();

  const lines = passagesBuf.toString("utf-8").split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line) as CorpusPassage;
    passages.push(rec);
    passageById.set(rec.passage_id, rec);
  }

  // Build BM25 index (k1 = 1.5, b = 0.75)
  const docCount = passages.length;
  const docLens = new Int32Array(docCount);
  const inverted = new Map<string, Array<[number, number]>>();
  let totalLen = 0;

  for (let i = 0; i < docCount; i += 1) {
    const p = passages[i]!;
    const toks = tokenizeClinical(p.embed_text ?? `${p.doc_title} ${p.section_path} ${p.text}`);
    docLens[i] = toks.length;
    totalLen += toks.length;
    const tf = new Map<string, number>();
    for (const t of toks) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    for (const [term, count] of tf.entries()) {
      let postings = inverted.get(term);
      if (!postings) {
        postings = [];
        inverted.set(term, postings);
      }
      postings.push([i, count]);
    }
  }

  const avgDocLen = docCount > 0 ? totalLen / docCount : 1;
  const k1 = 1.5;
  const b = 0.75;

  function bm25Search(query: string, topK = 18): Array<{ passage: CorpusPassage; score: number }> {
    const qToks = Array.from(new Set(tokenizeClinical(query)));
    if (qToks.length === 0 || docCount === 0) return [];
    const scores = new Float64Array(docCount);
    for (const term of qToks) {
      const postings = inverted.get(term);
      if (!postings) continue;
      const df = postings.length;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      for (const [docIdx, tf] of postings) {
        const dl = docLens[docIdx] ?? 0;
        const denom = tf + k1 * (1 - b + b * (dl / avgDocLen));
        scores[docIdx] = (scores[docIdx] ?? 0) + idf * ((tf * (k1 + 1)) / denom);
      }
    }
    const hits: Array<{ idx: number; score: number }> = [];
    for (let i = 0; i < docCount; i += 1) {
      if (scores[i]! > 0) hits.push({ idx: i, score: scores[i]! });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, topK).map((h) => ({ passage: passages[h.idx]!, score: h.score }));
  }

  // Load GV100 knowledge graph if present
  const nodesById = new Map<string, ClinicalGraphNode>();
  let edges: ClinicalGraphEdge[] = [];
  const edgesByNodeId = new Map<string, ClinicalGraphEdge[]>();
  const edgesByPassageId = new Map<string, ClinicalGraphEdge[]>();
  const edgesByRelation = new Map<string, ClinicalGraphEdge[]>();
  let graphSchema = "triaggent-clinical-graph/v1";
  let graphStats = {
    node_count: 0,
    edge_count: 0,
    verified_triple_mentions: 0,
    rejected_ungrounded_triples: 0,
  };

  if (fs.existsSync(graphPath)) {
    const graphJson = JSON.parse(fs.readFileSync(graphPath, "utf-8")) as {
      schema?: string;
      stats?: typeof graphStats;
      nodes?: ClinicalGraphNode[];
      edges?: ClinicalGraphEdge[];
    };
    graphSchema = graphJson.schema ?? graphSchema;
    if (graphJson.stats) graphStats = graphJson.stats;
    for (const n of graphJson.nodes ?? []) {
      nodesById.set(n.id, n);
    }
    edges = graphJson.edges ?? [];
    for (const ed of edges) {
      const sList = edgesByNodeId.get(ed.source) ?? [];
      sList.push(ed);
      edgesByNodeId.set(ed.source, sList);

      const tList = edgesByNodeId.get(ed.target) ?? [];
      tList.push(ed);
      edgesByNodeId.set(ed.target, tList);

      const rList = edgesByRelation.get(ed.relation) ?? [];
      rList.push(ed);
      edgesByRelation.set(ed.relation, rList);

      for (const ev of ed.evidence ?? []) {
        const pList = edgesByPassageId.get(ev.passage_id) ?? [];
        pList.push(ed);
        edgesByPassageId.set(ev.passage_id, pList);
      }
    }
  }

  const neighborsByPassageId = new Map<string, NeighborEntry[]>();
  if (fs.existsSync(neighborsPath)) {
    const nbJson = JSON.parse(fs.readFileSync(neighborsPath, "utf-8")) as {
      neighbors?: Record<string, NeighborEntry[]>;
    };
    for (const [pid, list] of Object.entries(nbJson.neighbors ?? {})) {
      neighborsByPassageId.set(pid, list);
    }
  }

  _cachedIndex = {
    corpusDir,
    corpusVersion: "triaggent-clinical-corpus/v2",
    corpusSha256,
    graphSchema,
    graphStats,
    passages,
    passageById,
    nodesById,
    edges,
    edgesByNodeId,
    edgesByPassageId,
    edgesByRelation,
    neighborsByPassageId,
    bm25Search,
  };

  return _cachedIndex;
}
