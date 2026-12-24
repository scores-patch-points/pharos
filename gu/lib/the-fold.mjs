// the-fold.mjs — THE FOLD: the one pipeline. khora reads, janus reasons, penelope judges.
// It reads each source into EOT through the codec, reasons with janus (cues/readings/facts),
// attests with the ant swarm, and lets penelope ASSERT on convergence or REOPEN — every stage
// woven to pharos by its owner. This is the single entrypoint; gu/pipeline.mjs is its body.
export { pipeline as theFold, pipeline } from './pipeline.mjs';
export { pipeline as default } from './pipeline.mjs';
