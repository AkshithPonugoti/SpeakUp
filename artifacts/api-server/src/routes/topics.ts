import { getRubric, modeIds } from "../lib/rubrics";
import { Router } from "express";
import { generateTopicWithFallback } from "../lib/ai";
import { logger } from "../lib/logger";
import { db, learningPreferencesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { parseLearningContext } from "../lib/adaptive-progress";

const router = Router();

const TOPICS_BY_CATEGORY: Record<string, string[]> = {
  Technology: [
    "Should Artificial Intelligence replace traditional classrooms?",
    "Is social media making us more or less connected as humans?",
    "How will quantum computing change cybersecurity?",
    "Are self-driving cars ready for widespread adoption?",
    "Should companies be held responsible for algorithmic bias?",
  ],
  Business: [
    "What makes a great leader in today's remote work era?",
    "Is entrepreneurship a viable career path for everyone?",
    "How should companies balance profit with social responsibility?",
    "What is the future of work in the age of automation?",
    "Should startups prioritize growth or profitability?",
  ],
  Education: [
    "Should universities still be the standard path to success?",
    "How can schools better prepare students for real-world challenges?",
    "Is standardized testing an accurate measure of intelligence?",
    "Should coding be a mandatory subject in schools?",
    "What role should technology play in modern education?",
  ],
  Environment: [
    "What individual actions have the greatest impact on climate change?",
    "Should governments ban single-use plastics globally?",
    "Is nuclear energy the solution to our energy crisis?",
    "How can cities become more sustainable in the next decade?",
    "Should companies face stricter penalties for environmental damage?",
  ],
  Healthcare: [
    "Should mental health be treated with the same priority as physical health?",
    "Is universal healthcare a right or a privilege?",
    "How can technology improve access to healthcare in rural areas?",
    "Should health insurance companies cover preventive care?",
    "What is the most pressing global health challenge today?",
  ],
  Leadership: [
    "What qualities define an effective leader in a crisis?",
    "Can leadership skills be taught or are they innate?",
    "How should leaders handle failure within their teams?",
    "What is the most important trait for a successful manager?",
    "How can young professionals develop leadership skills early in their career?",
  ],
  Interview: [
    "Tell me about a time you overcame a significant challenge.",
    "Where do you see yourself professionally in five years?",
    "How do you handle working under pressure and tight deadlines?",
    "Describe your greatest professional achievement so far.",
    "What motivates you to do your best work every day?",
  ],
  Storytelling: [
    "Describe a moment that completely changed your perspective on life.",
    "Tell the story of the most important lesson you have ever learned.",
    "Describe a person who has had the greatest influence on your life.",
    "Tell a story about a time when you took a risk that paid off.",
    "Describe a challenge that made you stronger.",
  ],
  CurrentAffairs: [
    "What is the most important global challenge we face today?",
    "How should governments respond to the rise of misinformation?",
    "What role should social media play in political discourse?",
    "How has the pandemic permanently changed how we live and work?",
    "What is the future of democracy in a digital age?",
  ],
  PersonalExperiences: [
    "Describe a failure that ultimately led to your success.",
    "What has been the most transformative experience of your life?",
    "How has traveling or exposure to different cultures shaped your worldview?",
    "What is the most valuable skill you have developed, and how?",
    "Describe a time you had to stand up for something you believed in.",
  ],
  PersuasiveSpeaking: [
    "Convince the audience that reading books is more valuable than watching videos.",
    "Argue why every adult should learn a second language.",
    "Persuade your audience that remote work is better than office work.",
    "Make a case for why failure is more valuable than success.",
    "Convince others that simplicity is the key to a fulfilling life.",
  ],
  Debate: [
    "Social media does more harm than good to society.",
    "The benefits of globalization outweigh its disadvantages.",
    "Artificial intelligence will create more jobs than it eliminates.",
    "Space exploration is a worthwhile investment for humanity.",
    "Privacy is more important than security in the digital age.",
  ],
};

const DIFFICULTY_ESTIMATED_MINUTES: Record<string, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

router.get("/topics/random", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const category = (req.query.category as string) || "";
  const difficulty = (req.query.difficulty as string) || "medium";

  const practiceMode = String(req.query.practiceMode || "general");
  if (
    !(modeIds as readonly string[]).includes(practiceMode) ||
    !["easy", "medium", "hard"].includes(difficulty)
  ) {
    res
      .status(400)
      .json({ error: "Choose a valid practice mode and difficulty." });
    return;
  }
  const categories = Object.keys(TOPICS_BY_CATEGORY);
  const selectedCategory = categories.includes(category)
    ? category
    : categories[Math.floor(Math.random() * categories.length)];

  try {
    const [preference] = await db
      .select()
      .from(learningPreferencesTable)
      .where(eq(learningPreferencesTable.userId, req.user.id));
    const context = parseLearningContext(preference ?? {})!;
    // Try AI-generated topic first, fall back to static
    let title: string;
    let tips: string[];

    try {
      const generated = await generateTopicWithFallback(
        selectedCategory,
        difficulty,
        practiceMode,
        context,
      );
      title = generated.title;
      tips = generated.tips;
    } catch (aiError) {
      logger.warn(
        { aiError },
        "AI topic generation failed across all providers, using static topic",
      );
      const topicList = TOPICS_BY_CATEGORY[selectedCategory];
      const ordinaryTopic =
        topicList[Math.floor(Math.random() * topicList.length)];
      title = (
        {
          general: ordinaryTopic,
          interview: `Tell me about a time you solved a challenge related to ${selectedCategory}. What did you do and what was the result?`,
          presentation: `Present one useful idea about ${selectedCategory} to an audience new to the subject.`,
          storytelling: `Tell a real story about a lesson you learned related to ${selectedCategory}.`,
          debate: `Take a position on this statement, support it, and consider an opposing view: ${ordinaryTopic}`,
          conversation: `Explain one thing you enjoy about ${selectedCategory} to a new friend, then ask a follow-up question.`,
        } as Record<string, string>
      )[practiceMode];
      tips = [
        getRubric(practiceMode).criteria,
        "Use specific examples to support your points",
        "Conclude with a memorable takeaway",
      ];
    }

    if (context.audience)
      tips.push(`Address your audience: ${context.audience}.`);
    if (context.jobRole)
      tips.push(`Use an example relevant to your role: ${context.jobRole}.`);
    if (context.purpose)
      tips.push(`Keep this purpose in view: ${context.purpose}.`);
    if (context.timeLimitSeconds)
      tips.push(
        `State one main point and one example within ${context.timeLimitSeconds} seconds.`,
      );
    res.json({
      id: `topic_${Date.now()}`,
      title,
      category: selectedCategory,
      difficulty,
      practiceMode,
      estimatedMinutes: DIFFICULTY_ESTIMATED_MINUTES[difficulty] ?? 2,
      tips,
    });
  } catch (error) {
    logger.error({ error }, "Failed to generate topic");
    res.status(500).json({ error: "Failed to generate topic" });
  }
});

export default router;
