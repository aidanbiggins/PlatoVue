// The assistant surfaces: the `/ask` canvas, the composer, and the answer
// renderer both surfaces share. See AnswerBlocks.tsx for the block contract.

export { AssistantCanvas } from './AssistantCanvas';
export type { AssistantCanvasProps } from './AssistantCanvas';
export { AssistantComposer } from './AssistantComposer';
export type { AssistantComposerProps } from './AssistantComposer';
export {
  STARTER_QUESTIONS,
  groupStarters,
} from './assistantQuestions';
export { shortModelName, thinkingPhrases } from './thinking';
export type { StarterQuestion } from './assistantQuestions';
export { AnswerBlocks } from './AnswerBlocks';
export type { AnswerBlocksProps } from './AnswerBlocks';
export { AnswerMarkdown, renderInlineMarkdown } from './AnswerMarkdown';
export { AnswerMetrics } from './AnswerMetrics';
export { AnswerTable } from './AnswerTable';
export { AnswerChart } from './AnswerChart';
export { AnswerActions, AnswerCallout, AnswerLinks } from './AnswerSimpleBlocks';
export {
  BLOCK_CARD,
  formatCost,
  formatDisplayNumber,
  formatMetricValue,
  formatUsage,
  isNumericFormat,
  metricDelta,
  toDisplayNumber,
  toNumber,
} from './answerFormat';
