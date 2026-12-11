export type View = 'home' | 'diagnostic' | 'submitted' | 'mastery' | 'report' | 'course-diagnostic' | 'knowledge-profile' | 'personalized-path'

export type AppSection =
  | 'landing'
  | 'overview'
  | 'courses'
  | 'diagnostic'
  | 'profile'
  | 'path'
  | 'lesson'
  | 'adaptive'
  | 'demo'
  | 'report'

export type QuestionPhase = 'diagnostic' | 'mastery'

export interface Option {
  id: string
  label: string
  text: string
}

export interface ReasoningOption {
  id: string
  label: string
  text: string
}

export interface Question {
  id: string
  conceptId: string
  phase: QuestionPhase
  prompt: string
  context?: string
  options: Option[]
  reasoningPrompt: string
  reasoningOptions: ReasoningOption[]
  correctOptionId: string
  correctReasoningId: string
  explanation: string
  misconceptionSignals: string[]
}

export interface Concept {
  id: string
  subjectId: string
  title: string
  eyebrow: string
  summary: string
  estimatedMinutes: number
  prerequisiteIds: string[]
  diagnosticQuestionIds: string[]
  masteryQuestionIds: string[]
}

export interface Subject {
  id: string
  name: string
  description: string
  conceptIds: string[]
}

export interface ContentCatalog {
  subjects: Subject[]
  concepts: Concept[]
  questions: Question[]
  misconceptions: MisconceptionRule[]
}

export interface QuestionResponse {
  questionId: string
  selectedOptionId: string
  selectedReasoningId: string
}

export interface QuestionResult extends QuestionResponse {
  isCorrect: boolean
}

export type DiagnosticStatus = 'diagnosed' | 'ambiguous' | 'insufficient_evidence'
export type DiagnosticConfidence = 'high' | 'medium' | 'low'

export interface EvidenceCondition {
  questionId: string
  selectedOptionId?: string
  selectedReasoningId?: string
  weight: number
  explanation: string
}

export interface MisconceptionRule {
  id: string
  label: string
  description: string
  prerequisiteIds: string[]
  threshold: number
  evidence: EvidenceCondition[]
}

export interface DiagnosticEvidence {
  misconceptionId: string
  questionId: string
  weight: number
  explanation: string
}

export interface DiagnosticCandidate {
  misconceptionId: string
  label: string
  description: string
  prerequisiteIds: string[]
  score: number
  confidence: DiagnosticConfidence
  evidence: DiagnosticEvidence[]
}

export interface DiagnosticResult {
  status: DiagnosticStatus
  confidence: DiagnosticConfidence
  candidates: DiagnosticCandidate[]
  primary?: DiagnosticCandidate
}

export interface AttemptRecord {
  id: string
  conceptId: string
  startedAt: string
  completedAt: string
  questionResults: QuestionResult[]
  correctCount: number
  totalQuestions: number
  diagnosis?: DiagnosticResult
  interventionProgress?: InterventionProgress
  masteryResult?: MasteryResult
}

export interface InterventionProgress {
  interventionId: string
  presented: boolean
  attempted: boolean
  responseId?: string
  isCorrect?: boolean
  completed: boolean
}

export type MasteryStatus = 'passed' | 'needs_practice' | 'insufficient_evidence'

export interface MasteryResult {
  status: MasteryStatus
  questionResults: QuestionResult[]
  correctCount: number
  totalQuestions: number
  completedAt: string
}

export interface ProgressStore {
  version: 1
  attempts: AttemptRecord[]
}

export type CourseView = 'home' | 'diagnostic' | 'submitted' | 'mastery' | 'report' | 'course-diagnostic' | 'knowledge-profile' | 'personalized-path'

export interface DiagnosticQuestionResponse {
  questionId: string
  selectedOptionId: string
  selectedReasoningId: string
}

export interface TopicDiagnosticQuestionResult {
  questionId: string
  selectedOptionId: string
  selectedReasoningId: string
  outcome: 'both_correct' | 'answer_only' | 'incorrect'
  answerCorrect: boolean
  reasoningCorrect: boolean
}

export interface TopicDiagnosticResult {
  topicId: string
  topicTitle: string
  foundational: TopicDiagnosticQuestionResult
  applied: TopicDiagnosticQuestionResult
  completedAt: string
  attemptCount: number
}

export interface TopicKnowledgeProfile {
  topicId: string
  topicTitle: string
  baselineFoundationalResult: 'correct' | 'incorrect' | 'not_assessed'
  baselineAppliedResult: 'correct' | 'incorrect' | 'not_assessed'
  baselineAnswerCorrect: boolean
  baselineReasoningCorrect: boolean
  weakConcepts: string[]
  repeatedMisconceptions: string[]
  diagnosticAttempts: number
  latestDiagnosticResult: TopicDiagnosticResult | null
  postLearningMastery: 'not_started' | 'in_progress' | 'mastered' | 'needs_review'
  lastStudiedAt: string | null
}

export interface KnowledgeProfile {
  sessionId: string
  courseFileName: string
  diagnosticStartedAt: string | null
  diagnosticCompletedAt: string | null
  completionPercentage: number
  topicsAssessed: string[]
  topicsNotAssessed: string[]
  overallFoundationalCorrect: number
  overallFoundationalTotal: number
  overallAppliedCorrect: number
  overallAppliedTotal: number
  totalCorrectAnswers: number
  totalCorrectReasoning: number
  topicProfiles: Record<string, TopicKnowledgeProfile>
}

export interface TopicRecommendation {
  topicId: string
  topicTitle: string
  priority: 'high' | 'medium' | 'low'
  reason: string
  action: 'start' | 'revisit' | 'continue' | 'mastered' | 'not_assessed'
  dependsOnPrerequisites: boolean
  prerequisiteStatus: 'satisfied' | 'needs_practice' | 'not_assessed'
  baselineResult: 'correct' | 'incorrect' | 'not_assessed'
}

export interface PersonalizedPath {
  recommendedNextTopic: TopicRecommendation | null
  topicsNeedingRevision: TopicRecommendation[]
  topicsReadyToStudy: TopicRecommendation[]
  topicsMastered: TopicRecommendation[]
  topicsNotAssessed: TopicRecommendation[]
  diagnosticProgress: number
  masteryProgress: number
}

export type LearningGapType =
  | 'foundational_gap'
  | 'application_gap'
  | 'reasoning_gap'
  | 'repeated_misconception'
  | 'demonstrated_understanding'

export interface LearningGap {
  topicId: string
  topicTitle: string
  gapType: LearningGapType
  reason: string
  foundationalCorrect: boolean
  appliedCorrect: boolean
  reasoningCorrect: boolean
  repeatedMisconception: boolean
  attemptCount: number
  identifiedAt: string
}

export type DifficultyLevel = 'foundation' | 'developing' | 'applied' | 'advanced'

export interface DifficultyProgression {
  topicId: string
  currentLevel: DifficultyLevel
  previousLevel: DifficultyLevel | null
  reason: string
  foundationalCorrect: boolean
  appliedCorrect: boolean
  reasoningCorrect: boolean
  attemptCount: number
  lastUpdated: string
}

export interface PracticeQuestion {
  id: string
  topicId: string
  difficulty: DifficultyLevel
  prompt: string
  options: Array<{ id: string; label: string; text: string; feedback: string }>
  reasoningOptions: Array<{ id: string; label: string; text: string; feedback: string }>
  correctOptionId: string
  correctReasoningId: string
  sourceQuote: string
  generatedAt: string
  sourceType: 'cached' | 'generated'
}

export interface PracticeAttempt {
  topicId: string
  questionId: string
  selectedOptionId: string
  selectedReasoningId: string
  outcome: 'both_correct' | 'answer_only' | 'incorrect'
  answerCorrect: boolean
  reasoningCorrect: boolean
  gapType: LearningGapType
  completedAt: string
}

export interface InterventionRecord {
  id: string
  topicId: string
  topicTitle: string
  interventionType: 'review_concept' | 'practice_application' | 'explain_reasoning' | 'targeted_misconception' | 'progress_to_next'
  targetConcept: string
  reason: string
  recommendedActivity: string
  expectedOutcome: string
  completionStatus: 'pending' | 'completed' | 'skipped'
  completedAt: string | null
}

export interface ImprovementRecord {
  topicId: string
  topicTitle: string
  baselineFoundationalCorrect: boolean
  baselineAppliedCorrect: boolean
  baselineReasoningCorrect: boolean
  currentFoundationalCorrect: boolean
  currentAppliedCorrect: boolean
  currentReasoningCorrect: boolean
  attemptsCount: number
  improved: boolean
  lastStudiedAt: string
}

export interface AdaptiveLearningState {
  topicId: string
  learningGap: LearningGap | null
  intervention: InterventionRecord | null
  difficulty: DifficultyProgression | null
  practiceQuestions: PracticeQuestion[]
  currentPracticeQuestionIndex: number
  practiceAttempts: PracticeAttempt[]
  improvement: ImprovementRecord | null
}
