/**
 * LangGraph orchestration: outline → slide content → AI enrichment → layout → persist.
 * Improves narrative quality vs a single-shot JSON call by adding a dedicated "enrich" pass.
 */

import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { JobStatus, PresentationStatus } from "@prisma/client";
import { LayoutDesignEngine } from "../agents/layout-design-engine";
import { OutlineGenerator } from "../agents/outline-generator";
import { SlideContentGenerator, slideContentEnvelopeSchema } from "../agents/slide-content-generator";
import { OpenAIProvider } from "../llm/openaiProvider";
import type { LLMProvider } from "../llm/llmProvider";
import type { LayoutOutput, OutlineOutput, SlideContentOutput } from "../types/ai";
import { env } from "../config/env";
import { createChatModel } from "../lib/openai-chat";
import { prisma } from "../lib/prisma";
import { persistGeneratedPresentation } from "./generation.service";
import { enhanceSlides } from "./designIntelligence.service";
import { runSlideQualityEnhancer } from "../agents/slideQualityEnhancer";
import { ensurePinnedImagesForPresentation } from "./deck-image-sync.service";
import { runSlideCriticRefinementDeck } from "../agents/slideRefinerAgent";

const PresentationGenState = Annotation.Root({
  presentationId: Annotation<string>,
  generationJobId: Annotation<string>,
  slideCountTarget: Annotation<number>,
  prompt: Annotation<string>,
  templateTheme: Annotation<Record<string, unknown> | undefined>,
  outline: Annotation<OutlineOutput | undefined>,
  content: Annotation<SlideContentOutput | undefined>,
  layout: Annotation<LayoutOutput | undefined>,
  enrichNote: Annotation<string | undefined>,
  criticRefineNote: Annotation<string | undefined>,
});

type GenState = typeof PresentationGenState.State;

function getLlm(): LLMProvider | undefined {
  try {
    return new OpenAIProvider();
  } catch {
    return undefined;
  }
}

async function nodeOutline(state: GenState): Promise<Partial<GenState>> {
  const llm = getLlm();
  const outlineInput = {
    presentationId: state.presentationId,
    prompt: state.prompt,
    slideCountTarget: state.slideCountTarget,
  };
  const outline = await new OutlineGenerator(llm).generate(outlineInput).catch(async (error) => {
    await prisma.job.update({
      where: { id: state.generationJobId },
      data: {
        resultJson: {
          warning: "LLM outline generation failed, fallback used.",
          outlineError: String(error),
        },
      },
    });
    return new OutlineGenerator(undefined).generate(outlineInput);
  });

  await prisma.job.update({
    where: { id: state.generationJobId },
    data: { resultJson: outline },
  });

  return { outline };
}

async function nodeContent(state: GenState): Promise<Partial<GenState>> {
  if (!state.outline) throw new Error("LangGraph: outline missing");
  const outline = state.outline;
  const llm = getLlm();
  const content = await new SlideContentGenerator(llm).generate(outline).catch(async (error) => {
    await prisma.job.update({
      where: { id: state.generationJobId },
      data: {
        resultJson: {
          warning: "LLM slide content generation failed, fallback used.",
          contentError: String(error),
          outline,
        },
      },
    });
    return new SlideContentGenerator(undefined).generate(outline);
  });

  await prisma.job.update({
    where: { id: state.generationJobId },
    data: { resultJson: { outline, content } },
  });

  return { content };
}

/**
 * Second LLM pass (LangChain ChatOpenAI + structured output): punchier bullets, better image keywords.
 */
async function nodeEnrich(state: GenState): Promise<Partial<GenState>> {
  if (!state.content || !state.outline) return {};
  if (!env.OPENAI_API_KEY) {
    return { enrichNote: "skipped: no OPENAI_API_KEY" };
  }

  const n = state.outline.slidePlan.length;
  const schema = slideContentEnvelopeSchema(n);

  try {
    const model = createChatModel(0.35);
    const structured = model.withStructuredOutput(schema);

    const improved = await structured.invoke([
      new SystemMessage(
        [
          "You are a senior presentation editor. You polish deck JSON for maximum clarity and persuasion (Gamma / top-tier consulting bar).",
          "Return ONLY valid structured data matching the schema. Keep slideNumber and slideTitle per slide EXACTLY as in the input (character-for-character).",
          "",
          "NON-NEGOTIABLE STYLE:",
          "- Human strategist voice, not AI-template phrasing.",
          "- Each slide should do a distinct narrative job (context, proof, contrast, decision, close).",
          "- Use concrete nouns/verbs; avoid abstraction and fluff.",
          "- Keep balanced content density: complete but not overloaded.",
          "",
          "Edit everything else freely:",
          "- bullets: tighten wording; remove redundancy; ensure 4-6 per slide when possible; target 8-14 words each; vary openers; replace vague claims with sharper phrasing.",
          "- keyMessage: make it a memorable one-liner — opinionated, specific, not a bland summary.",
          "- speakerNotes: rewrite for spoken delivery — emphasis, transition, optional anecdote; never duplicate all bullets.",
          "- references: 0–2 image keywords per slide; upgrade generic terms to vivid, searchable scenes (setting + mood + one subject). No URLs.",
          "",
          "Ban lazy corporate filler and templated starts (e.g. 'The Impact of...', 'Understanding...', 'Exploring...') unless unavoidable.",
          "Minimize words like 'leverage', 'synergy', 'ecosystem', 'paradigm', 'best-in-class', 'world-class'.",
          "Ensure consecutive slides do not start bullets the same way or reuse the same metaphor.",
          "FACTUALITY: do not invent precise statistics, years, or quotes unless broadly established.",
        ].join("\n"),
      ),
      new HumanMessage(
        [
          `Presentation objective: ${state.outline.objective}`,
          "",
          "Current slide JSON (rewrite in place; preserve slideNumber and slideTitle):",
          JSON.stringify(state.content),
        ].join("\n"),
      ),
    ]);

    await prisma.job.update({
      where: { id: state.generationJobId },
      data: {
        resultJson: {
          outline: state.outline,
          content: improved,
          enrich: "langchain_structured",
        },
      },
    });

    return { content: improved as SlideContentOutput, enrichNote: "ok" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`[LangGraph] enrich node failed: ${msg}`);
    return { enrichNote: `skipped: ${msg.slice(0, 200)}` };
  }
}

async function nodeDesignIntelligence(state: GenState): Promise<Partial<GenState>> {
  if (!state.content) return {};
  const enhanced = enhanceSlides(state.content);
  await prisma.job.update({
    where: { id: state.generationJobId },
    data: {
      resultJson: {
        ...(state.outline ? { outline: state.outline } : {}),
        content: enhanced,
        designIntelligence: "applied",
      },
    },
  });
  return { content: enhanced };
}

async function nodeLayout(state: GenState): Promise<Partial<GenState>> {
  if (!state.content) throw new Error("LangGraph: content missing");
  const llm = getLlm();
  const layout = await new LayoutDesignEngine(llm)
    .generate(state.content, state.templateTheme)
    .catch(async (error) => {
      await prisma.job.update({
        where: { id: state.generationJobId },
        data: {
          resultJson: {
            warning: "LLM layout generation failed, fallback used.",
            layoutError: String(error),
            outline: state.outline,
            content: state.content,
          },
        },
      });
      return new LayoutDesignEngine(undefined).generate(state.content!, state.templateTheme);
    });

  await prisma.job.update({
    where: { id: state.generationJobId },
    data: { resultJson: { outline: state.outline, content: state.content, layout } },
  });

  return { layout };
}

async function nodeSlideQuality(state: GenState): Promise<Partial<GenState>> {
  if (!state.content || !state.layout) return {};
  const contentCriticRefined = await runSlideCriticRefinementDeck(state.content);
  const contentFinal = await runSlideQualityEnhancer({
    content: contentCriticRefined,
    layout: state.layout,
    presentationTopic: state.prompt,
    tone: "professional",
  });
  await prisma.job.update({
    where: { id: state.generationJobId },
    data: {
      resultJson: {
        ...(state.outline ? { outline: state.outline } : {}),
        content: contentFinal,
        layout: state.layout,
        slideQualityEnhancement: "applied",
      },
    },
  });
  return { content: contentFinal };
}

async function nodePersist(state: GenState): Promise<Partial<GenState>> {
  if (!state.outline || !state.content || !state.layout) {
    throw new Error("LangGraph: incomplete state for persist");
  }
  await persistGeneratedPresentation({
    presentationId: state.presentationId,
    generationJobId: state.generationJobId,
    outline: state.outline,
    content: state.content,
    layout: state.layout,
    pipelineTag: "langgraph",
    skipTitleRewrite: true,
  });
  return {};
}

function buildPresentationGraph() {
  return new StateGraph(PresentationGenState)
    .addNode("node_outline", nodeOutline)
    .addNode("node_content", nodeContent)
    .addNode("node_enrich", nodeEnrich)
    .addNode("node_designIntelligence", nodeDesignIntelligence)
    .addNode("node_layout", nodeLayout)
    .addNode("node_slideQuality", nodeSlideQuality)
    .addNode("node_persist", nodePersist)
    .addEdge(START, "node_outline")
    .addEdge("node_outline", "node_content")
    .addEdge("node_content", "node_enrich")
    .addEdge("node_enrich", "node_designIntelligence")
    .addEdge("node_designIntelligence", "node_layout")
    .addEdge("node_layout", "node_slideQuality")
    .addEdge("node_slideQuality", "node_persist")
    .addEdge("node_persist", END)
    .compile();
}

function getGraph() {
  // Build fresh each run to avoid stale in-memory node/channel mappings after hot reload.
  return buildPresentationGraph();
}

export async function runPresentationGenerationLangGraph(
  presentationId: string,
  generationJobId: string,
  slideCountTarget: number,
): Promise<void> {
  await prisma.job.update({
    where: { id: generationJobId },
    data: {
      status: JobStatus.PROCESSING,
      startedAt: new Date(),
    },
  });

  const presentation = await prisma.presentation.findUnique({
    where: { id: presentationId },
    include: { template: true },
  });

  if (!presentation) {
    throw new Error(`Presentation not found: ${presentationId}`);
  }

  await prisma.presentation.update({
    where: { id: presentation.id },
    data: { status: PresentationStatus.PROCESSING },
  });

  const templateTheme = presentation.template?.theme as Record<string, unknown> | undefined;

  const graph = getGraph();
  await graph.invoke({
    presentationId,
    generationJobId,
    slideCountTarget,
    prompt: presentation.prompt,
    templateTheme,
  });

  // Pin one image per slide so preview and export stay consistent.
  const imageSync = await ensurePinnedImagesForPresentation({
    presentationId,
    concurrency: 2,
  }).catch(() => null);
  if (imageSync) {
    const currentJob = await prisma.job.findUnique({
      where: { id: generationJobId },
      select: { resultJson: true },
    });
    const current = (currentJob?.resultJson ?? {}) as Record<string, unknown>;
    await prisma.job.update({
      where: { id: generationJobId },
      data: {
        resultJson: {
          ...current,
          imageSync,
        },
      },
    });
  }
}
