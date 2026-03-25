import type { LLMProvider } from "../llm/llmProvider";
import type { LayoutOutput, SlideContentOutput } from "../types/ai";
import { z } from "zod";
import { env } from "../config/env";

const layoutCycle: LayoutOutput["slideDesigns"][number]["layoutType"][] = [
  // Start with visuals (matches the "image left, content right" style).
  "two_column",
  "title_bullets",
  "two_column",
  "title_bullets",
  "summary",
];

export class LayoutDesignEngine {
  constructor(private readonly llm?: LLMProvider, private readonly model: string = env.OPENAI_CHAT_MODEL) {}

  async generate(
    content: SlideContentOutput,
    templateTheme?: {
      background?: string;
      card?: { fill?: string; radius?: number; shadow?: boolean };
      title?: { color?: string; fontSize?: number; bold?: boolean };
      body?: { color?: string; fontSize?: number };
    },
  ): Promise<LayoutOutput> {
    if (!this.llm) {
      const slideDesigns = content.slides.map((slide, index) => ({
        slideNumber: slide.slideNumber,
        layoutType: layoutCycle[index % layoutCycle.length] ?? "title_bullets",
        elementOrder: ["title", "bullets", "keyMessage"],
        emphasis: index === 0 || index === content.slides.length - 1 ? ("high" as const) : ("medium" as const),
        visualHints: ["Use high contrast heading", "Maintain generous spacing"],
        // Deterministic coordinate plan:
        // We keep it simple but vary placements per slide to avoid the "same layout every time" effect.
        visualPlan: {
          elements: [
            // Optional image zone.
            ...(slide.references?.length
              ? [
                  {
                    kind: "image" as const,
                    x: 0.3 + (index % 3) * 0.25,
                    y: 0.55 + (index % 2) * 0.05,
                    w: 6.0 - (index % 4) * 0.1,
                    h: 5.9,
                    imageQueryIndex: 0,
                  },
                ]
              : []),
            {
              kind: "title" as const,
              x: slide.references?.length ? 7.05 : 0.95,
              y: 0.9 + (index % 2) * 0.05,
              w: slide.references?.length ? 5.6 : 11.4,
              h: 0.8,
              style: {
                fontSize: (templateTheme?.title?.fontSize ?? 26) + (index % 2 === 0 ? 4 : 0),
                fontFace: ["Calibri", "Georgia", "Arial"][index % 3],
                color: templateTheme?.title?.color ?? "#1B6EF3",
                bold: true,
              },
            },
            {
              kind: "bullets" as const,
              x: slide.references?.length ? 7.05 : 1.05,
              y: 1.7 + (index % 3) * 0.04,
              w: slide.references?.length ? 5.6 : 11.2,
              h: 4.7,
              style: {
                fontSize: templateTheme?.body?.fontSize ?? 18,
                fontFace: ["Calibri", "Verdana", "Trebuchet MS"][index % 3],
                color: templateTheme?.body?.color ?? "#8CA3C7",
                bold: false,
              },
            },
            {
              kind: "keyMessage" as const,
              x: slide.references?.length ? 7.05 : 1.05,
              y: 6.15,
              w: slide.references?.length ? 5.6 : 11.2,
              h: 0.55,
              style: {
                fontSize: 10,
                fontFace: ["Calibri", "Arial"][index % 2],
                color: templateTheme?.title?.color ?? "#1B6EF3",
                bold: true,
              },
            },
          ],
        },
      }));

      const bg = typeof templateTheme?.background === "string" ? templateTheme.background : undefined;
      const cardFill = typeof templateTheme?.card?.fill === "string" ? templateTheme.card.fill : undefined;
      const titleColor =
        typeof templateTheme?.title?.color === "string" ? templateTheme.title.color : undefined;
      const bodyColor = typeof templateTheme?.body?.color === "string" ? templateTheme.body.color : undefined;

      return {
        slideDesigns,
        globalTheme: {
          colorPalette: [
            cardFill ?? "#0A2540",
            titleColor ?? "#1B6EF3",
            bodyColor ?? "#8CA3C7",
            bg ?? "#EAF0FA",
          ],
          typography: {
            fontFamily: "Calibri",
            headingWeight: 700,
            bodyWeight: 400,
          },
          spacingScale: 8,
        },
      };
    }

    const schema = layoutOutputSchema(content.slides.length);

    return this.llm.generateJson({
      model: this.model,
      messages: [
        {
          role: "system",
          content:
            "You are an expert presentation layout and design token generator. Output strictly valid JSON that matches the schema.",
        },
        {
          role: "user",
          content: [
            "Generate design tokens for each slide based on slide titles and bullet content.",
            "When present, honor design intelligence fields per slide: slideType (hero|section|content|stat|split|visual), gammaStyle.layoutPreset, visualPriority, contentDensity, description (narrative paragraph), imageQuery — align layoutType and visualPlan with these (e.g. stat → summary or metrics-friendly layout; hero/visual → two_column; section → section_break when appropriate).",
            templateTheme
              ? `Template theme (use these colors): ${JSON.stringify(templateTheme)}`
              : "No template theme provided; choose an appropriate palette.",
            `Slide content JSON: ${JSON.stringify(content)}`,
            "Rules:",
            "- layoutType must be one of the allowed enums",
            "- elementOrder should list which content blocks appear first to last",
            "- globalTheme should be consistent across slides",
            "- visualPlan must include coordinates for title, bullets, keyMessage, and an image zone when references exist.",
            "- Coordinates must fit within slide size 13.333 x 7.5 (x,y from top-left).",
            "- Avoid overlaps: keep title/bullets/keyMessage not intersecting with image zone when image is present.",
          ].join("\n"),
        },
      ],
      schema,
      responseGuidance: "Prefer title + bullets layouts. Use summary layout for last slide.",
    });
  }
}

function layoutOutputSchema(expectedSlideCount: number) {
  const layoutTypeSchema = z.enum(["title", "title_bullets", "two_column", "section_break", "summary"]);

  return z.object({
    slideDesigns: z
      .array(
        z.object({
          slideNumber: z.number().int().min(1),
          layoutType: layoutTypeSchema,
          elementOrder: z.array(z.string().min(1)).min(1),
          emphasis: z.enum(["low", "medium", "high"]),
          visualHints: z.array(z.string().min(1)).min(0).default([]),
          visualPlan: z
            .object({
              elements: z
                .array(
                  z.object({
                    kind: z.enum(["title", "bullets", "keyMessage", "image"]),
                    x: z.number().min(0).max(13.333),
                    y: z.number().min(0).max(7.5),
                    w: z.number().min(0.1).max(13.333),
                    h: z.number().min(0.1).max(7.5),
                    imageQueryIndex: z.number().int().min(0).optional(),
                    style: z
                      .object({
                        fontSize: z.number().min(6).max(60).optional(),
                        fontFace: z.string().min(1).optional(),
                        color: z.string().min(1).optional(),
                        bold: z.boolean().optional(),
                      })
                      .optional(),
                  }),
                )
                .min(3)
                .max(4),
            })
        }),
      )
      .length(expectedSlideCount),
    globalTheme: z.object({
      colorPalette: z.array(z.string().min(1)).min(1),
      typography: z.object({
        fontFamily: z.string().min(1),
        headingWeight: z.number().int().min(100).max(900),
        bodyWeight: z.number().int().min(100).max(900),
      }),
      spacingScale: z.number().min(1),
    }),
  });
}
