# Nexora demo script

**Run time:** about 2–3 minutes. **Path tested:** Stack vs. Queue diagnosis → targeted intervention → LIFO prerequisite focus → unseen mastery check.

## Before the demo

From `/home/ubuntu/Nexora`, run the README command `npm run dev` and open the printed local URL, normally `http://localhost:5173/`. To start clean, open **My report**, choose **Clear local progress**, then select **Back to learning**. The app stores an empty version-1 progress record in this browser after reset. No account or API key is needed.

## Talk track and actions

### 1. Problem and setup — 20 seconds

**Say:** “A quiz can mark an answer right or wrong without showing which mental model led to it. Nexora asks learners to show both an answer and their reasoning for a specific data-structures concept.”

**Do:** Select **Stack vs. queue behavior** and click **Start diagnostic**.

### 2. Diagnostic signal — 40 seconds

**Say:** “The diagnostic uses authored questions and deterministic rules. This run will test whether the learner is treating a stack like a queue.”

**Do:** Complete the three diagnostic questions with these choices:

1. For “A stack starts empty. You push A, then B, then pop once,” choose **A** and **First in, first out**.
2. For the queue question, choose **1** and **First in, first out**.
3. For the operation-trace question, choose **9** and **Trace the sequence**.

Click **Finish diagnostic**. The result should read **Likely misconception identified** and **Treating a stack like a queue**.

### 3. Targeted intervention — 35 seconds

**Say:** “The app selects authored teaching content for that signal. Here it explains that a stack is LIFO: the newest unremoved item is on top.”

**Do:** Review the stack diagram and choose **7 — it is on top** for the exercise. Click **Check answer** and show the completion feedback.

### 4. Prerequisite focus — 20 seconds

**Say:** “The report links this diagnosed pattern to its authored prerequisite. It marks LIFO as a likely practice focus, rather than claiming a measured prerequisite score.”

**Do:** Click **View my report**. Point to **Last in, first out (LIFO)** under **Likely practice focus**.

### 5. Unseen mastery check — 45 seconds

**Say:** “After the intervention is completed, the app unlocks two questions that were not used in the diagnostic. It checks both the selected answer and the reasoning.”

**Do:** Click **Start unseen mastery check**. For the stack question choose **8** and **LIFO, traced in order**. For the queue question choose **Q** and **FIFO, updating the front**. Finish the check and show **Mastery demonstrated on unseen questions** in the report.

## Presenter notes

The diagnosis is a likely pattern from local authored rules, not an AI-generated assessment. Prerequisite focus is also an authored mapping. Mastery applies only to the two fixed unseen questions in this concept. The app stores progress in the current browser; it does not sync between devices.