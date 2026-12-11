import { useEffect, useMemo, useRef, useState } from 'react'
import {
  analyzeCourseViaApi,
  checkAiProxyHealth,
  clearAdaptiveLearningViaApi,
  clearCourseStateViaApi,
  fetchCourseStateViaApi,
  fetchDiagnosticStateViaApi,
  fetchKnowledgeProfileViaApi,
  fetchRecommendationsViaApi,
  getOrCreateCourseSessionId,
  saveCoursePlanViaApi,
  startDiagnosticViaApi,
  submitDiagnosticViaApi,
  type CourseProgressReport,
  type DiagnosticSubmitResponse,
  type KnowledgeProfile,
  type PersonalizedPath,
  type ProxyHealthStatus,
  type TopicProgressRecord,
} from './api/topicStudyClient'
import { CourseOutlinePanel } from './components/CourseOutlinePanel'
import { CourseDashboardPanel } from './components/CourseDashboardPanel'
import { CourseUploadPanel } from './components/CourseUploadPanel'
import { DiagnosticIntroduction } from './components/DiagnosticIntroduction'
import { KnowledgeProfilePanel } from './components/KnowledgeProfilePanel'
import { PersonalizedPathPanel } from './components/PersonalizedPathPanel'
import { CourseDiagnosticPanel } from './components/CourseDiagnosticPanel'
import { TopicStudyPanel } from './components/TopicStudyPanel'
import { catalog, getMasteryQuestionsForConcept, getQuestionsForConcept } from './content/catalog'
import { buildAttemptRecord, isAttemptComplete, isResponseComplete } from './domain/assessment'
import {
  addPlanTopic,
  approveCoursePlan,
  movePlanTopic,
  removePlanTopic,
  renamePlanTopic,
  reopenCoursePlan,
  type CourseStudyPlan,
} from './domain/courseAnalysis'
import {
  extractCourseTextFromFile,
  type CourseUploadError,
  type UploadedCourseDocument,
} from './domain/courseUpload'
import type { TopicStudyPackage } from './domain/topicStudy'
import { diagnoseResponses } from './domain/diagnosis'
import { buildMasteryResult, canStartMasteryCheck, recordMasteryResult } from './domain/mastery'
import { buildConceptGraph } from './domain/prerequisiteGraph'
import { interventions, recordInterventionAttempt, selectIntervention, type Intervention } from './domain/interventions'
import type { DiagnosticResult, QuestionResponse, TopicDiagnosticResult, View } from './domain/models'
import { appendAttempt, readProgress, saveProgress } from './storage/progress'
import './styles.css'

const storage = typeof window === 'undefined' ? undefined : window.localStorage

export default function App() {
  const [view, setView] = useState<View>('home')
  const [selectedSubjectId, setSelectedSubjectId] = useState(catalog.subjects[0]?.id ?? '')
  const [selectedConceptId, setSelectedConceptId] = useState('')
  const [questionIndex, setQuestionIndex] = useState(0)
  const [responses, setResponses] = useState<QuestionResponse[]>([])
  const [startedAt, setStartedAt] = useState('')
  const [progress, setProgress] = useState(() => readProgress(storage))
  const [uploadedCourse, setUploadedCourse] = useState<UploadedCourseDocument | null>(null)
  const [uploadError, setUploadError] = useState<CourseUploadError | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [planSaveError, setPlanSaveError] = useState<string | null>(null)
  const [isReadingUpload, setIsReadingUpload] = useState(false)
  const [isAnalyzingCourse, setIsAnalyzingCourse] = useState(false)
  const [isSavingPlan, setIsSavingPlan] = useState(false)
  const [coursePlan, setCoursePlan] = useState<CourseStudyPlan | null>(null)
  const [topicStudyCache, setTopicStudyCache] = useState<Record<string, TopicStudyPackage>>({})
  const [topicProgressMap, setTopicProgressMap] = useState<Record<string, TopicProgressRecord>>({})
  const [courseReport, setCourseReport] = useState<CourseProgressReport | null>(null)
  const [proxyHealth, setProxyHealth] = useState<ProxyHealthStatus | null>(null)
  const [studySessionId] = useState(() => getOrCreateCourseSessionId(storage))
  const [diagnosticStage, setDiagnosticStage] = useState<'introduction' | 'question' | 'results' | 'path' | null>(null)
  const [diagnosticCurrentTopicIndex, setDiagnosticCurrentTopicIndex] = useState(0)
  const [diagnosticResults, setDiagnosticResults] = useState<Record<string, TopicDiagnosticResult>>({})
  const [diagnosticIsLoading, setDiagnosticIsLoading] = useState(false)
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null)
  const [knowledgeProfile, setKnowledgeProfile] = useState<KnowledgeProfile | null>(null)
  const [personalizedPath, setPersonalizedPath] = useState<PersonalizedPath | null>(null)
  const [selectedTopicId, setSelectedTopicId] = useState<string>('')
  const previousView = useRef(view)

  const selectedSubject = catalog.subjects.find((subject) => subject.id === selectedSubjectId)
  const availableConcepts = catalog.concepts.filter((concept) => selectedSubject?.conceptIds.includes(concept.id))
  const selectedConcept = catalog.concepts.find((concept) => concept.id === selectedConceptId)
  const questions = useMemo(() => selectedConcept ? getQuestionsForConcept(selectedConcept.id) : [], [selectedConcept])
  const masteryQuestions = useMemo(() => selectedConcept ? getMasteryQuestionsForConcept(selectedConcept.id) : [], [selectedConcept])
  const activeQuestions = view === 'mastery' ? masteryQuestions : questions
  const currentQuestion = activeQuestions[questionIndex]
  const currentResponse = responses.find((response) => response.questionId === currentQuestion?.id)
  const latestAttempt = progress.attempts.at(-1)

  useEffect(() => {
    if (previousView.current === view) return
    previousView.current = view
    document.querySelector<HTMLElement>('.page-frame h1')?.focus({ preventScroll: true })
  }, [view])

  useEffect(() => {
    let active = true
    checkAiProxyHealth(fetch, studySessionId).then((status) => {
      if (active) setProxyHealth(status)
    })
    fetchCourseStateViaApi(studySessionId).then((res) => {
      if (!active || !res.ok) return
      if (res.state.course) setUploadedCourse(res.state.course)
      if (res.state.plan) setCoursePlan(res.state.plan)
      if (res.state.topicPackages) setTopicStudyCache(res.state.topicPackages)
      if (res.state.topicProgress) setTopicProgressMap(res.state.topicProgress)
      if (res.state.report) setCourseReport(res.state.report)
    })
    return () => {
      active = false
    }
  }, [studySessionId])

  useEffect(() => {
    let active = true
    const restoreDiagnostic = async () => {
      const state = await fetchDiagnosticStateViaApi(studySessionId)
      if (!active || !state.ok) return
      if (state.diagnostic) {
        setDiagnosticStage('results')
        setDiagnosticResults((state.diagnostic as Record<string, TopicDiagnosticResult>) || {})
      }
      if (state.knowledgeProfile) {
        setKnowledgeProfile(state.knowledgeProfile)
      }
      const path = await fetchRecommendationsViaApi(studySessionId)
      if (active && path.ok) {
        setPersonalizedPath(path.path)
        // If we have a personalized path but no diagnostic stage set yet,
        // navigate to topic study with the recommended next topic.
        if (!state.diagnostic && path.path?.recommendedNextTopic) {
          setDiagnosticStage(null)
          setSelectedTopicId(path.path.recommendedNextTopic.topicId)
        }
      }
    }
    if (coursePlan?.approved) {
      void restoreDiagnostic()
    }
    return () => {
      active = false
    }
  }, [studySessionId, coursePlan?.approved])

  const startAssessment = () => {
    if (!selectedConcept) return
    setResponses([])
    setQuestionIndex(0)
    setStartedAt(new Date().toISOString())
    setView('diagnostic')
  }

  const updateResponse = (patch: Partial<QuestionResponse>) => {
    if (!currentQuestion) return
    setResponses((previous) => {
      const existing = previous.find((response) => response.questionId === currentQuestion.id)
      const nextResponse = {
        questionId: currentQuestion.id,
        selectedOptionId: existing?.selectedOptionId ?? '',
        selectedReasoningId: existing?.selectedReasoningId ?? '',
        ...patch,
      }
      return existing
        ? previous.map((response) => response.questionId === currentQuestion.id ? nextResponse : response)
        : [...previous, nextResponse]
    })
  }

  const finishAssessment = () => {
    if (!selectedConcept || !isAttemptComplete(questions, responses)) return
    const diagnosis = diagnoseResponses(responses, catalog.misconceptions)
    const attempt = buildAttemptRecord(selectedConcept.id, startedAt, questions, responses, diagnosis)
    const intervention = selectIntervention(diagnosis)
    attempt.interventionProgress = { interventionId: intervention.id, presented: true, attempted: false, completed: false }
    const nextProgress = appendAttempt(progress, attempt)
    saveProgress(nextProgress, storage)
    setProgress(nextProgress)
    setView('submitted')
  }

  const startMastery = () => {
    const attempt = progress.attempts.at(-1)
    if (!attempt || !canStartMasteryCheck(attempt, getMasteryQuestionsForConcept(attempt.conceptId))) return
    setSelectedConceptId(attempt.conceptId)
    setResponses([])
    setQuestionIndex(0)
    setStartedAt(new Date().toISOString())
    setView('mastery')
  }

  const finishMastery = () => {
    const attempt = progress.attempts.at(-1)
    if (!attempt || !canStartMasteryCheck(attempt, masteryQuestions) || !isAttemptComplete(masteryQuestions, responses)) return
    const updated = recordMasteryResult(attempt, buildMasteryResult(masteryQuestions, responses))
    const nextProgress = { ...progress, attempts: progress.attempts.map((item) => item.id === attempt.id ? updated : item) }
    saveProgress(nextProgress, storage)
    setProgress(nextProgress)
    setView('report')
  }

  const recordExercise = (responseId: string) => {
    const attempt = progress.attempts.at(-1)
    if (!attempt || !attempt.diagnosis) return
    const intervention = selectIntervention(attempt.diagnosis)
    const updated = { ...attempt, interventionProgress: recordInterventionAttempt(intervention, responseId, attempt.interventionProgress) }
    const nextProgress = { ...progress, attempts: progress.attempts.map((item) => item.id === attempt.id ? updated : item) }
    saveProgress(nextProgress, storage)
    setProgress(nextProgress)
  }

  const resetProgress = () => {
    const nextProgress = { version: 1 as const, attempts: [] }
    saveProgress(nextProgress, storage)
    setProgress(nextProgress)
  }

  const goHome = () => setView('home')

  const runBackendCourseAnalysis = async (document: UploadedCourseDocument) => {
    setIsAnalyzingCourse(true)
    setAnalysisError(null)
    const analysisResult = await analyzeCourseViaApi(document, { sessionId: studySessionId })
    setIsAnalyzingCourse(false)
    if (analysisResult.ok) {
      setCoursePlan(analysisResult.plan)
      setCourseReport(analysisResult.report)
      setTopicStudyCache({})
      setTopicProgressMap({})
      setPlanSaveError(null)
      setProxyHealth((prev) => ({
        available: true,
        reachable: true,
        mode: analysisResult.analysis.mode ?? prev?.mode,
        provider: analysisResult.analysis.provider ?? prev?.provider,
        model: analysisResult.analysis.model ?? prev?.model,
        liveProviderConnected: (analysisResult.analysis.mode ?? prev?.mode) === 'live',
        sessionLimit: prev?.sessionLimit,
        remainingCalls: analysisResult.remainingCalls ?? prev?.remainingCalls,
      }))
    } else {
      setCoursePlan(null)
      setCourseReport(null)
      setTopicStudyCache({})
      setTopicProgressMap({})
      setAnalysisError(analysisResult.message)
      if (analysisResult.code === 'UNAVAILABLE') {
        setProxyHealth((prev) => ({
          available: false,
          reachable: false,
          mode: prev?.mode,
          provider: prev?.provider,
          model: prev?.model,
          reason: analysisResult.message,
        }))
      }
    }
  }

  const handleCourseFileSelected = async (file: File) => {
    setIsReadingUpload(true)
    setUploadError(null)
    setAnalysisError(null)
    setPlanSaveError(null)
    const result = await extractCourseTextFromFile(file)
    setIsReadingUpload(false)
    if (result.ok) {
      setUploadedCourse(result.document)
      setCoursePlan(null)
      setTopicStudyCache({})
      setTopicProgressMap({})
      setCourseReport(null)
      await runBackendCourseAnalysis(result.document)
    } else {
      setUploadedCourse(null)
      setCoursePlan(null)
      setTopicStudyCache({})
      setTopicProgressMap({})
      setCourseReport(null)
      setUploadError(result.error)
    }
  }

  const updateAndPersistPlan = async (nextPlan: CourseStudyPlan | null, clearCachedTopics = false) => {
    if (!nextPlan) return
    setIsSavingPlan(true)
    setPlanSaveError(null)
    const saved = await saveCoursePlanViaApi(nextPlan, { sessionId: studySessionId })
    setIsSavingPlan(false)
    if (saved.ok) {
      setCoursePlan(saved.plan)
      setCourseReport(saved.report)
      if (clearCachedTopics) {
        setTopicStudyCache({})
        setTopicProgressMap({})
      }
    } else {
      setPlanSaveError(saved.message)
    }
  }

  const clearUploadedCourse = async () => {
    if (uploadedCourse && typeof window !== 'undefined' && !window.confirm(
      `Clear "${uploadedCourse.fileName}" and all of its saved study progress? This cannot be undone.`,
    )) return
    setUploadedCourse(null)
    setCoursePlan(null)
    setTopicStudyCache({})
    setTopicProgressMap({})
    setCourseReport(null)
    setUploadError(null)
    setAnalysisError(null)
    setPlanSaveError(null)
    setDiagnosticStage(null)
    setDiagnosticCurrentTopicIndex(0)
    setDiagnosticResults({})
    setDiagnosticIsLoading(false)
    setDiagnosticError(null)
    setKnowledgeProfile(null)
    setPersonalizedPath(null)
    setSelectedTopicId('')
    await clearCourseStateViaApi(studySessionId)
    await clearAdaptiveLearningViaApi(studySessionId)
  }

  const startCourseDiagnostic = async () => {
    setDiagnosticIsLoading(true)
    setDiagnosticError(null)
    const result = await startDiagnosticViaApi({ sessionId: studySessionId })
    setDiagnosticIsLoading(false)
    if (result.ok) {
      setDiagnosticStage('question')
      setDiagnosticCurrentTopicIndex(0)
      setDiagnosticResults({})
    } else {
      setDiagnosticError(result.message)
    }
  }

  const submitCourseDiagnosticAnswer = async (
    topicId: string,
    foundational: { questionId: string; selectedOptionId: string; selectedReasoningId: string },
    applied: { questionId: string; selectedOptionId: string; selectedReasoningId: string },
  ) => {
    setDiagnosticIsLoading(true)
    setDiagnosticError(null)
    const result = await submitDiagnosticViaApi(
      { topicId, foundational, applied },
      { sessionId: studySessionId },
    )
    setDiagnosticIsLoading(false)
    if (result.ok) {
      setDiagnosticResults((prev) => ({
        ...prev,
        [topicId]: result.diagnosticResult,
      }))
      setKnowledgeProfile(result.knowledgeProfile)
      const topics = coursePlan?.topics || []
      const nextIndex = diagnosticCurrentTopicIndex + 1
      if (nextIndex >= topics.length) {
        setDiagnosticStage('results')
        const pathResult = await fetchRecommendationsViaApi(studySessionId)
        if (pathResult.ok) {
          setPersonalizedPath(pathResult.path)
        }
      } else {
        setDiagnosticCurrentTopicIndex(nextIndex)
      }
    } else {
      setDiagnosticError(result.message)
    }
  }

  const viewKnowledgeProfile = () => setDiagnosticStage('results')
  const viewPersonalizedPath = () => setDiagnosticStage('path')
  const restartDiagnostic = () => {
    setDiagnosticStage('question')
    setDiagnosticCurrentTopicIndex(0)
    setDiagnosticResults({})
    setKnowledgeProfile(null)
    setPersonalizedPath(null)
    setSelectedTopicId('')
  }

  const goToTopicStudy = (topicId: string) => {
    setSelectedTopicId(topicId)
    setDiagnosticStage(null)
  }

  const returnToPath = () => setDiagnosticStage('path')
  const returnToResults = () => setDiagnosticStage('results')

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="wordmark" onClick={goHome} aria-label="Go to Nexora home">
          <span className="wordmark-mark">CF</span>
          <span>Nexora<span className="wordmark-dot">.</span>AI</span>
        </button>
        <div className="topbar-meta">
          <span className="status-dot" aria-hidden="true" />
          <span>
            {proxyHealth?.available
              ? proxyHealth.mode === 'live'
                ? `Live Gemini (${proxyHealth.model ?? 'gemini'})`
                : 'Mock backend (no live AI)'
              : 'Local study mode'}
          </span>
        </div>
        <nav className="topbar-nav" aria-label="Primary navigation">
          <button className={view === 'home' ? 'nav-link active' : 'nav-link'} onClick={goHome}>Learn</button>
          <button className={view === 'report' ? 'nav-link active' : 'nav-link'} onClick={() => setView('report')}>My report</button>
        </nav>
      </header>

      <main className="page-frame">
        {view === 'home' && (
          <>
            <HomeView
              selectedSubjectId={selectedSubjectId}
              onSubjectChange={(id) => { setSelectedSubjectId(id); setSelectedConceptId('') }}
              selectedConceptId={selectedConceptId}
              onConceptChange={setSelectedConceptId}
              selectedSubject={selectedSubject}
              availableConcepts={availableConcepts}
              selectedConcept={selectedConcept}
              latestAttempt={latestAttempt}
              attemptCount={progress.attempts.length}
              onStart={startAssessment}
              onReport={() => setView('report')}
              onUploadCourse={() => document.getElementById('course-upload-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            />
            <CourseUploadPanel
              document={uploadedCourse}
              error={uploadError}
              analysisError={analysisError}
              isReading={isReadingUpload}
              isAnalyzing={isAnalyzingCourse}
              proxyHealth={proxyHealth}
              onFileSelected={handleCourseFileSelected}
              onRetryAnalysis={() => {
                if (uploadedCourse) {
                  void runBackendCourseAnalysis(uploadedCourse)
                }
              }}
              onClear={clearUploadedCourse}
            />
            {uploadedCourse && (
              <CourseDashboardPanel
                document={uploadedCourse}
                plan={coursePlan}
                report={courseReport}
                profile={knowledgeProfile}
                path={personalizedPath}
                onResume={() => {
                  if (!coursePlan?.approved) return
                  if (personalizedPath?.recommendedNextTopic) {
                    setSelectedTopicId(personalizedPath.recommendedNextTopic.topicId)
                    setDiagnosticStage(null)
                  } else if (diagnosticResults && Object.keys(diagnosticResults).length > 0) {
                    setDiagnosticStage('results')
                  } else {
                    void startCourseDiagnostic()
                  }
                }}
              />
            )}
            {coursePlan && (
              <CourseOutlinePanel
                plan={coursePlan}
                isSaving={isSavingPlan}
                saveError={planSaveError}
                onRenameTopic={(topicId, nextTitle) =>
                  void updateAndPersistPlan(renamePlanTopic(coursePlan, topicId, nextTitle), true)
                }
                onMoveTopic={(topicId, direction) =>
                  void updateAndPersistPlan(movePlanTopic(coursePlan, topicId, direction), true)
                }
                onRemoveTopic={(topicId) =>
                  void updateAndPersistPlan(removePlanTopic(coursePlan, topicId), true)
                }
                onAddTopic={(title) =>
                  void updateAndPersistPlan(addPlanTopic(coursePlan, title), true)
                }
                onApprovePlan={() =>
                  void updateAndPersistPlan(approveCoursePlan(coursePlan))
                }
                onReopenPlan={() => {
                  void updateAndPersistPlan(reopenCoursePlan(coursePlan), true)
                }}
              />
            )}
            {uploadedCourse && coursePlan?.approved && diagnosticStage === null && personalizedPath === null && (
              <DiagnosticIntroduction
                courseFileName={uploadedCourse.fileName}
                topicCount={coursePlan.topics.length}
                onStart={startCourseDiagnostic}
                error={diagnosticError}
              />
            )}
            {uploadedCourse && coursePlan?.approved && diagnosticStage === 'question' && (
              <CourseDiagnosticPanel
                plan={coursePlan}
                document={uploadedCourse}
                sessionId={studySessionId}
                currentTopicIndex={diagnosticCurrentTopicIndex}
                topicResults={diagnosticResults}
                packageCache={topicStudyCache}
                onPackageCached={(key, pkg) =>
                  setTopicStudyCache((prev) => ({ ...prev, [key]: pkg }))
                }
                onSubmit={(topicId, foundational, applied) =>
                  void submitCourseDiagnosticAnswer(topicId, foundational, applied)
                }
                isLoading={diagnosticIsLoading}
                error={diagnosticError}
              />
            )}
            {uploadedCourse && coursePlan?.approved && diagnosticStage === 'results' && (
              <KnowledgeProfilePanel
                profile={knowledgeProfile}
                diagnosticResults={diagnosticResults}
                plan={coursePlan}
                onViewPath={viewPersonalizedPath}
                onRestart={restartDiagnostic}
              />
            )}
            {uploadedCourse && coursePlan?.approved && diagnosticStage === 'path' && (
              <PersonalizedPathPanel
                path={personalizedPath}
                profile={knowledgeProfile}
                plan={coursePlan}
                onStartTopic={(topicId) => {
                  setDiagnosticStage(null)
                  void goToTopicStudy(topicId)
                }}
                onBackToResults={viewKnowledgeProfile}
              />
            )}
            {uploadedCourse && coursePlan?.approved && diagnosticStage === null && personalizedPath !== null && (
              <TopicStudyPanel
                document={uploadedCourse}
                plan={coursePlan}
                sessionId={studySessionId}
                proxyHealth={proxyHealth}
                packageCache={topicStudyCache}
                topicProgressMap={topicProgressMap}
                courseReport={courseReport}
                knowledgeProfile={knowledgeProfile}
                initialTopicId={selectedTopicId || undefined}
                onProxyHealthUpdate={setProxyHealth}
                onPackageCached={(key, pkg) =>
                  setTopicStudyCache((prev) => ({ ...prev, [key]: pkg }))
                }
                onProgressUpdated={(updatedTopicProgress, nextReport) => {
                  setTopicProgressMap((prev) => ({
                    ...prev,
                    [updatedTopicProgress.topicId]: updatedTopicProgress,
                  }))
                  setCourseReport(nextReport)
                }}
                onReturnToPath={returnToPath}
                onReturnToResults={returnToResults}
              />
            )}
          </>
        )}

        {(view === 'diagnostic' || view === 'mastery') && currentQuestion && selectedConcept && (
          <DiagnosticView
            conceptTitle={selectedConcept.title}
            questions={activeQuestions}
            sectionLabel={view === 'mastery' ? 'UNSEEN MASTERY CHECK / 02' : 'DIAGNOSTIC / 01'}
            instruction={view === 'mastery' ? 'Answer independently using both the final answer and your reasoning. These questions were not part of the diagnostic.' : 'Show your reasoning. The signal is in the steps, not only the final answer.'}
            finishLabel={view === 'mastery' ? 'Finish mastery check' : 'Finish diagnostic'}
            questionIndex={questionIndex}
            question={currentQuestion}
            response={currentResponse}
            onBack={() => setView(view === 'mastery' ? 'submitted' : 'home')}
            onAnswer={(selectedOptionId) => updateResponse({ selectedOptionId })}
            onReasoning={(selectedReasoningId) => updateResponse({ selectedReasoningId })}
            onPrevious={() => setQuestionIndex((index) => Math.max(0, index - 1))}
            onNext={() => setQuestionIndex((index) => Math.min(activeQuestions.length - 1, index + 1))}
            onFinish={view === 'mastery' ? finishMastery : finishAssessment}
          />
        )}

        {view === 'submitted' && selectedConcept && latestAttempt && (
          <SubmittedView
            conceptTitle={selectedConcept.title}
            correctCount={latestAttempt.correctCount}
            totalQuestions={latestAttempt.totalQuestions}
            diagnosis={latestAttempt.diagnosis}
            intervention={latestAttempt.diagnosis ? selectIntervention(latestAttempt.diagnosis) : interventions.find((i) => i.id === 'clarify-stack-queue')!}
            interventionProgress={latestAttempt.interventionProgress}
            canStartMastery={canStartMasteryCheck(latestAttempt, masteryQuestions)}
            onExerciseAttempt={recordExercise}
            onStartMastery={startMastery}
            onReport={() => setView('report')}
            onRetry={startAssessment}
          />
        )}

        {view === 'report' && (
          <ReportView progress={progress} onReset={resetProgress} onLearn={goHome} onStartMastery={startMastery} onResumeIntervention={() => {
            const attempt = progress.attempts.at(-1)
            if (!attempt || attempt.masteryResult) return
            setSelectedConceptId(attempt.conceptId)
            setView('submitted')
          }} />
        )}
      </main>

      <footer className="site-footer">
        <span>Nexora · diagnostic learning lab</span>
        <span>Progress stays in this browser</span>
      </footer>
    </div>
  )
}

type HomeViewProps = {
  selectedSubjectId: string
  onSubjectChange: (id: string) => void
  selectedConceptId: string
  onConceptChange: (id: string) => void
  selectedSubject?: (typeof catalog.subjects)[number]
  availableConcepts: (typeof catalog.concepts)
  selectedConcept?: (typeof catalog.concepts)[number]
  latestAttempt?: ReturnType<typeof readProgress>['attempts'][number]
  attemptCount: number
  onStart: () => void
  onReport: () => void
  onUploadCourse: () => void
}

function HomeView({
  selectedSubjectId,
  onSubjectChange,
  selectedConceptId,
  onConceptChange,
  selectedSubject,
  availableConcepts,
  selectedConcept,
  latestAttempt,
  attemptCount,
  onStart,
  onReport,
  onUploadCourse,
}: HomeViewProps) {
  return (
    <section className="home-layout">
      <div className="home-hero">
        <p className="kicker">UNDERSTAND THE CONCEPT. FIX THE MISCONCEPTION.</p>
        <h1 tabIndex={-1}>Good answers can still hide a shaky mental model.</h1>
        <p className="hero-copy">Nexora asks you to show your reasoning, then points you toward the idea that needs work. Start with a short diagnostic in Data Structures & Algorithms.</p>
        <div className="hero-note"><span className="note-line" />No answer generation. No guessing what you know.</div>
        <div className="home-entry-grid" aria-label="Choose how to start learning">
          <div className="home-entry-card built-in">
            <span className="entry-card-label">OPTION A · BUILT-IN DIAGNOSTIC</span>
            <strong>Find a gap in Stack vs. Queue reasoning</strong>
            <span>Diagnose a misconception, practice it, and prove mastery with unseen questions.</span>
            <button type="button" className="primary-button compact-btn" onClick={onStart}>Start built-in diagnostic <span>→</span></button>
          </div>
          <div className="home-entry-card course">
            <span className="entry-card-label">OPTION B · UPLOAD MY COURSE</span>
            <strong>Turn your own notes into a learning path</strong>
            <span>Upload `.txt` or `.md` notes, approve the outline, and study grounded topic lessons.</span>
            <button type="button" className="secondary-button compact-btn" onClick={onUploadCourse}>Upload course notes <span>↓</span></button>
          </div>
        </div>
      </div>

      <div className="selection-panel panel">
        <div className="panel-heading">
          <div>
            <span className="section-index">01</span>
            <h2>Choose a learning area</h2>
          </div>
          <span className="panel-caption">{catalog.subjects.length} subject available</span>
        </div>
        <div className="subject-list">
          {catalog.subjects.map((subject) => (
            <button
              key={subject.id}
              className={selectedSubjectId === subject.id ? 'subject-card selected' : 'subject-card'}
              onClick={() => onSubjectChange(subject.id)}
            >
              <span className="subject-number">A</span>
              <span>
                <strong>{subject.name}</strong>
                <small>{subject.description}</small>
              </span>
              <span className="arrow">→</span>
            </button>
          ))}
        </div>

        {selectedSubject && (
          <div className="concept-section">
            <div className="panel-heading compact">
              <div>
                <span className="section-index">02</span>
                <h2>Pick a concept</h2>
              </div>
              <span className="panel-caption">Start with one gap</span>
            </div>
            <div className="concept-list">
              {availableConcepts.map((concept) => (
                <button
                  key={concept.id}
                  className={selectedConceptId === concept.id ? 'concept-card selected' : 'concept-card'}
                  onClick={() => onConceptChange(concept.id)}
                >
                  <span className="concept-topline"><span>{concept.eyebrow}</span><span>{concept.estimatedMinutes} min</span></span>
                  <strong>{concept.title}</strong>
                  <span>{concept.summary}</span>
                </button>
              ))}
            </div>
            <div className="selection-footer">
              <span>{selectedConcept ? 'Ready for a reasoning check.' : 'Select a concept to continue.'}</span>
              <button className="primary-button" disabled={!selectedConcept} onClick={onStart}>Start diagnostic <span>→</span></button>
            </div>
          </div>
        )}
      </div>

      <aside className="home-aside">
        <div className="aside-label">YOUR SIGNAL</div>
        <div className="signal-card">
          <span className="signal-number">{attemptCount.toString().padStart(2, '0')}</span>
          <span className="signal-title">completed attempts</span>
          <p>{latestAttempt ? `Latest: ${latestAttempt.correctCount}/${latestAttempt.totalQuestions} reasoning checks passed.` : 'Your first attempt will appear here after you finish a diagnostic.'}</p>
          {latestAttempt && <button className="text-button" onClick={onReport}>Open learning report <span>↗</span></button>}
        </div>
        <div className="quote-card">
          <span className="quote-mark">“</span>
          <p>The goal is not to get another explanation. It is to know what changed in your reasoning.</p>
        </div>
      </aside>
    </section>
  )
}

type DiagnosticViewProps = {
  conceptTitle: string
  questions: ReturnType<typeof getQuestionsForConcept>
  sectionLabel: string
  instruction: string
  finishLabel: string
  questionIndex: number
  question: ReturnType<typeof getQuestionsForConcept>[number]
  response?: QuestionResponse
  onBack: () => void
  onAnswer: (id: string) => void
  onReasoning: (id: string) => void
  onPrevious: () => void
  onNext: () => void
  onFinish: () => void
}

function DiagnosticView({ conceptTitle, questions, sectionLabel, instruction, finishLabel, questionIndex, question, response, onBack, onAnswer, onReasoning, onPrevious, onNext, onFinish }: DiagnosticViewProps) {
  const complete = isResponseComplete(response)
  const isLast = questionIndex === questions.length - 1

  return (
    <section className="diagnostic-layout">
      <div className="diagnostic-sidebar">
        <button className="back-link" onClick={onBack}>← Back to concepts</button>
        <div className="diagnostic-sidebar-title">
          <span className="kicker">{sectionLabel}</span>
          <h1 tabIndex={-1}>{conceptTitle}</h1>
          <p>{instruction}</p>
        </div>
        <div className="question-rail" aria-label="Assessment progress">
          {questions.map((candidate, index) => (
            <div key={candidate.id} aria-current={index === questionIndex ? 'step' : undefined} className={index === questionIndex ? 'rail-item current' : index < questionIndex ? 'rail-item done' : 'rail-item'}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <div><strong>{index === questionIndex ? 'Current check' : index < questionIndex ? 'Captured' : 'Up next'}</strong><small>Reasoning signal</small></div>
            </div>
          ))}
        </div>
        <div className="sidebar-footnote"><span className="status-dot" />Local session · autosaved when complete</div>
      </div>

      <div className="question-area">
        <div className="question-meta"><span>QUESTION {String(questionIndex + 1).padStart(2, '0')} / {String(questions.length).padStart(2, '0')}</span><span>{Math.round(((questionIndex + 1) / questions.length) * 100)}% mapped</span></div>
        <div className="question-progress" role="progressbar" aria-label="Assessment progress" aria-valuemin={1} aria-valuemax={questions.length} aria-valuenow={questionIndex + 1}><span style={{ width: `${((questionIndex + 1) / questions.length) * 100}%` }} /></div>
        <div className="question-card">
          <p className="kicker">TRACE THE OPERATION</p>
          <h2 aria-live="polite" aria-atomic="true">{question.prompt}</h2>
          {question.context && <p className="question-context">{question.context}</p>}
          <fieldset>
            <legend>Choose an answer</legend>
            <div className="answer-list">
              {question.options.map((option) => (
                <label key={option.id} className={response?.selectedOptionId === option.id ? 'answer-option selected' : 'answer-option'}>
                  <input type="radio" name={`answer-${question.id}`} checked={response?.selectedOptionId === option.id} onChange={() => onAnswer(option.id)} />
                  <span className="answer-letter">{option.label}</span>
                  <span>{option.text}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="reasoning-fieldset">
            <legend>{question.reasoningPrompt}</legend>
            <div className="reasoning-list">
              {question.reasoningOptions.map((option) => (
                <label key={option.id} className={response?.selectedReasoningId === option.id ? 'reasoning-option selected' : 'reasoning-option'}>
                  <input type="radio" name={`reasoning-${question.id}`} checked={response?.selectedReasoningId === option.id} onChange={() => onReasoning(option.id)} />
                  <span><strong>{option.label}</strong><small>{option.text}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="question-actions">
          <button className="secondary-button" onClick={onPrevious} disabled={questionIndex === 0}>Previous</button>
          {isLast ? <button className="primary-button" onClick={onFinish} disabled={!complete}>{finishLabel} <span>→</span></button> : <button className="primary-button" onClick={onNext} disabled={!complete}>Next question <span>→</span></button>}
        </div>
      </div>
    </section>
  )
}

type SubmittedViewProps = { conceptTitle: string; correctCount: number; totalQuestions: number; diagnosis?: DiagnosticResult; intervention: Intervention; interventionProgress?: import('./domain/models').InterventionProgress; canStartMastery: boolean; onExerciseAttempt: (responseId: string) => void; onStartMastery: () => void; onReport: () => void; onRetry: () => void }

function SubmittedView({ conceptTitle, correctCount, totalQuestions, diagnosis, intervention, interventionProgress, canStartMastery, onExerciseAttempt, onStartMastery, onReport, onRetry }: SubmittedViewProps) {
  const primary = diagnosis?.primary
  const diagnosisTitle = diagnosis?.status === 'diagnosed'
    ? 'Likely misconception identified'
    : diagnosis?.status === 'ambiguous'
      ? 'More than one signal is possible'
      : 'No single misconception is confirmed'
  return (
    <section className="submitted-layout">
      <div className="submitted-mark">✓</div>
      <p className="kicker">DIAGNOSTIC CAPTURED</p>
      <h1 tabIndex={-1}>Your reasoning is now a starting point.</h1>
      <p className="submitted-copy">You completed the {conceptTitle} check with <strong>{correctCount} of {totalQuestions}</strong> reasoning signals matching the authored concept model.</p>
      <div className={`diagnosis-card ${diagnosis?.status ?? 'insufficient_evidence'}`}>
        <div className="diagnosis-card-heading"><span className="section-index">DETERMINISTIC SIGNAL REVIEW</span><span>{diagnosis?.confidence ?? 'low'} confidence</span></div>
        <h2>{diagnosisTitle}</h2>
        {primary ? <><p><strong>{primary.label}</strong> — {primary.description}</p><small>Evidence from {primary.evidence.length} response signal{primary.evidence.length === 1 ? '' : 's'} · This is a likely pattern, not a permanent label.</small></> : diagnosis?.status === 'ambiguous' ? <><p>The current answers support more than one authored explanation. Review the evidence in your report rather than treating either possibility as certain.</p><small>Evidence is intentionally not collapsed into a single claim.</small></> : <><p>The current answers do not provide enough consistent evidence for one authored misconception rule.</p><small>Correct or incomplete reasoning is kept as uncertainty, not labeled as a misconception.</small></>}
      </div>
      <InterventionPanel intervention={intervention} progress={interventionProgress} onAttempt={onExerciseAttempt} />
      <div className="submitted-actions">{canStartMastery && <button className="primary-button" onClick={onStartMastery}>Continue to unseen mastery check <span>→</span></button>}<button className={canStartMastery ? 'secondary-button' : 'primary-button'} onClick={onReport}>View my report <span>→</span></button><button className="secondary-button" onClick={onRetry}>Try again</button></div>
    </section>
  )
}

function InterventionPanel({ intervention, progress, onAttempt }: { intervention: Intervention; progress?: import('./domain/models').InterventionProgress; onAttempt: (responseId: string) => void }) {
  const [choice, setChoice] = useState(progress?.responseId ?? '')
  const [showFeedback, setShowFeedback] = useState(Boolean(progress?.attempted))
  const stack = intervention.visual === 'stack'
  const queue = intervention.visual === 'queue'
  const items = stack ? ['A', 'B'] : queue ? ['A', 'B'] : ['4', '6']
  return <section className="intervention-card" aria-labelledby="intervention-title">
    <p className="kicker">{intervention.misconceptionId ? 'TARGETED LEARNING INTERVENTION' : 'CLARIFICATION PRACTICE · DIAGNOSIS UNCERTAIN'}</p>
    <h2 id="intervention-title">{intervention.title}</h2>
    <div className="intervention-copy"><h3>What to notice</h3><p>{intervention.misconception}</p><h3>Why that reasoning misses the rule</h3><p>{intervention.whyIncorrect}</p><h3>The concept to use</h3><p>{intervention.correctUnderstanding}</p><h3>Example</h3><p>{intervention.example}</p></div>
    <div className={`structure-visual ${intervention.visual}`} role="img" aria-label={stack ? 'Stack: B is on top and is removed first' : queue ? 'Queue: A is at the front and leaves first' : 'Operation-by-operation stack trace'}>
      {stack && <><span className="visual-caption">TOP · pop next</span>{[...items].reverse().map((item) => <span className="visual-item" key={item}>{item}</span>)}<span className="visual-caption">BOTTOM</span></>}
      {queue && <><span className="visual-caption">FRONT · dequeue next →</span>{items.map((item) => <span className="visual-item" key={item}>{item}</span>)}<span className="visual-caption">BACK</span></>}
      {!stack && !queue && <div className="trace-steps">{(intervention.visual === 'trace' ? ['push 4 → [4]', 'push 6 → [4, 6]', 'pop → [4]', 'push 9 → [4, 9]'] : ['Stack: A then B → pop B', 'Queue: A then B → dequeue A']).map((step) => <span key={step}>{step}</span>)}</div>}
    </div>
    <div className="guided-exercise"><h3>Try it yourself</h3><p>{intervention.exercise.prompt}</p><fieldset><legend>Choose one answer</legend>{intervention.exercise.options.map((option) => <label className="exercise-option" key={option.id}><input type="radio" name="intervention-answer" value={option.id} checked={choice === option.id} onChange={() => { setChoice(option.id); setShowFeedback(false) }} />{option.label}</label>)}</fieldset>
      {showFeedback && progress?.attempted && <p className={progress.isCorrect ? 'exercise-feedback correct' : 'exercise-feedback'} role="status">{progress.isCorrect ? intervention.exercise.correctFeedback : intervention.exercise.incorrectFeedback}{progress.completed ? ' Intervention complete.' : ' You can change your answer and try again.'}</p>}
      <button className="primary-button" disabled={!choice} onClick={() => { onAttempt(choice); setShowFeedback(true) }}>{progress?.attempted ? 'Check again' : 'Check answer'}</button>
      <span className="exercise-status">{progress?.completed ? 'Completed' : progress?.attempted ? 'Attempt recorded · not complete yet' : 'Not attempted'}</span>
    </div>
  </section>
}

function PrerequisiteGraphView({ conceptId, diagnosis }: { conceptId: string; diagnosis?: DiagnosticResult }) {
  const graph = buildConceptGraph(diagnosis, conceptId)
  const center = 450
  return <section className="concept-graph-card" aria-labelledby="concept-graph-title">
    <p className="kicker">PREREQUISITE CONCEPT MAP</p>
    <h2 id="concept-graph-title">What this concept builds on</h2>
    <p className="graph-status">{graph.message}</p>
    {!graph.concept ? <p className="empty-state">{graph.message}</p> : <div className="concept-graph">
      <div className="graph-prerequisites">
        {graph.prerequisites.map((node) => <div className={node.needsPractice ? 'graph-node prerequisite needs-practice' : 'graph-node prerequisite'} key={node.id}>
          <span className="graph-node-kind">{node.needsPractice ? 'LIKELY PRACTICE FOCUS' : 'PREREQUISITE'}</span>
          <strong>{node.title}</strong><small>{node.description}</small>
        </div>)}
      </div>
      <svg className="graph-connectors" viewBox="0 0 900 100" preserveAspectRatio="none" role="img" aria-label={`Prerequisite relationships: ${graph.prerequisites.map((node) => node.title).join(', ')} support ${graph.concept.title}`}>
        <defs><marker id="graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" /></marker></defs>
        {graph.edges.map((edge, index) => {
          const x = ((index + 0.5) / graph.edges.length) * 900
          const focused = graph.focusedPrerequisiteIds.includes(edge.prerequisiteId)
          return <path key={edge.prerequisiteId} className={focused ? 'graph-edge focused' : 'graph-edge'} d={`M ${x} 0 C ${x} 58 ${center} 40 ${center} 92`} markerEnd="url(#graph-arrow)" />
        })}
      </svg>
      <div className="graph-concept-node"><span className="graph-node-kind">CURRENT CONCEPT</span><strong>{graph.concept.title}</strong><small>{graph.concept.description}</small></div>
    </div>}
    {diagnosis?.status === 'ambiguous' && <p className="graph-caution">Possible diagnosis signals are not mapped to an individual prerequisite.</p>}
  </section>
}

type ReportViewProps = { progress: ReturnType<typeof readProgress>; onReset: () => void; onLearn: () => void; onStartMastery: () => void; onResumeIntervention: () => void }

function ReportView({ progress, onReset, onLearn, onStartMastery, onResumeIntervention }: ReportViewProps) {
  const latestAttempt = progress.attempts.at(-1)
  const canResumeMastery = Boolean(latestAttempt && canStartMasteryCheck(latestAttempt, getMasteryQuestionsForConcept(latestAttempt.conceptId)))
  const canResumeIntervention = Boolean(latestAttempt && !latestAttempt.masteryResult && !latestAttempt.interventionProgress?.completed)
  return (
    <section className="report-layout">
      <div className="report-header"><div><p className="kicker">LEARNING REPORT</p><h1 tabIndex={-1}>Keep the evidence, not just the score.</h1><p>Completed attempts are stored only in this browser. Diagnosis uses authored deterministic rules, not an external AI service.</p></div><button className="secondary-button" onClick={onLearn}>Back to learning</button></div>
      <div className="report-summary"><div><span className="summary-label">Attempts</span><strong>{progress.attempts.length}</strong></div><div><span className="summary-label">Checks completed</span><strong>{progress.attempts.reduce((sum, attempt) => sum + attempt.totalQuestions + (attempt.masteryResult?.totalQuestions ?? 0), 0)}</strong></div><div><span className="summary-label">Correct signals</span><strong>{progress.attempts.reduce((sum, attempt) => sum + attempt.correctCount + (attempt.masteryResult?.correctCount ?? 0), 0)}</strong></div></div>
      <MasteryOutcomePanel attempt={latestAttempt} canStart={canResumeMastery} onStart={onStartMastery} canResumeIntervention={canResumeIntervention} onResumeIntervention={onResumeIntervention} />
      <PrerequisiteGraphView conceptId={latestAttempt?.conceptId ?? 'stack-queue-behavior'} diagnosis={latestAttempt?.diagnosis} />
      <div className="attempt-list"><div className="attempt-list-heading"><span>History</span><button className="text-button danger" onClick={onReset}>Clear local progress</button></div>{progress.attempts.length === 0 ? <div className="empty-state" role="status">No completed diagnostics yet. Choose a concept to begin.</div> : [...progress.attempts].reverse().map((attempt) => <div className="attempt-row" key={attempt.id}><span className="attempt-index">{String(progress.attempts.indexOf(attempt) + 1).padStart(2, '0')}</span><span><strong>Stack vs. queue behavior</strong><small>{attempt.diagnosis?.primary?.label ?? (attempt.diagnosis?.status === 'ambiguous' ? 'Ambiguous evidence' : 'Insufficient evidence')} · {new Date(attempt.completedAt).toLocaleString()}</small></span><span className="attempt-score">{attempt.correctCount}/{attempt.totalQuestions}<small>signals</small>{attempt.interventionProgress && <small className="intervention-history">{attempt.interventionProgress.completed ? 'Intervention complete' : attempt.interventionProgress.attempted ? `Exercise ${attempt.interventionProgress.isCorrect ? 'correct' : 'retry needed'}` : 'Intervention not attempted'}</small>}</span></div>)}</div>
    </section>
  )
}

function MasteryOutcomePanel({ attempt, canStart, onStart, canResumeIntervention, onResumeIntervention }: { attempt?: ReturnType<typeof readProgress>['attempts'][number]; canStart: boolean; onStart: () => void; canResumeIntervention: boolean; onResumeIntervention: () => void }) {
  const result = attempt?.masteryResult
  const title = result?.status === 'passed'
    ? 'Mastery demonstrated on unseen questions'
    : result?.status === 'needs_practice'
      ? 'More practice is recommended'
      : result?.status === 'insufficient_evidence'
        ? 'Insufficient evidence to determine mastery'
        : 'Mastery has not been assessed yet'
  const detail = result?.status === 'passed'
    ? 'Both new questions were answered correctly with the corresponding reasoning.'
    : result?.status === 'needs_practice'
      ? 'At least one answer or reasoning signal did not match the concept model. Revisit the intervention before drawing a mastery conclusion.'
      : result?.status === 'insufficient_evidence'
        ? 'The check did not contain complete responses to at least two unseen questions. No mastery claim is made.'
        : attempt?.interventionProgress?.completed
          ? 'The targeted exercise is complete. The unseen mastery check has not been recorded for this attempt.'
          : 'The unseen mastery check becomes available after the targeted exercise is completed correctly.'
  return <section className={`mastery-outcome ${result?.status ?? 'pending'}`} aria-labelledby="mastery-outcome-title">
    <div><p className="kicker">POST-INTERVENTION CHECK</p><h2 id="mastery-outcome-title">{title}</h2><p>{detail}</p></div>
    {result && <div className="mastery-score"><strong>{result.correctCount}/{result.totalQuestions}</strong><span>answer + reasoning</span></div>}
    {canResumeIntervention && <button className="primary-button mastery-start" onClick={onResumeIntervention}>Continue intervention practice <span>→</span></button>}
    {canStart && <button className="primary-button mastery-start" onClick={onStart}>Start unseen mastery check <span>→</span></button>}
    {attempt?.diagnosis?.status !== 'diagnosed' && attempt?.diagnosis && <small className="mastery-caveat">The earlier diagnosis remains uncertain; this outcome reflects performance on unseen questions and does not change the diagnosis.</small>}
  </section>
}
