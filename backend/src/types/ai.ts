export type GeneratePresentationInput = {
  presentationId: string;
  prompt: string;
  audience?: string;
  tone?: string;
  slideCountTarget?: number;
  language?: string;
  theme?: {
    style?: string;
    primaryColor?: string;
    secondaryColor?: string;
    fontFamily?: string;
  };
};

export type OutlineOutput = {
  title: string;
  objective: string;
  sections: Array<{ sectionTitle: string; purpose: string; slideCount: number }>;
  slidePlan: Array<{
    slideNumber: number;
    sectionTitle: string;
    slideTitle: string;
    intent: string;
  }>;
};

/** Consulting-style deck archetype (design intelligence → layout + premium export). */
export type DeckSlideType =
  | "hero"
  | "section"
  | "content"
  | "stat"
  | "split"
  | "visual"
  | "timeline"
  | "comparison"
  | "quote";

/** Gamma-aligned hints for preview / export (optional; merged with template). */
export type GammaStyleIntelligence = {
  layoutPreset?: "hero_split" | "two_column" | "three_cards" | "stats_split" | "title_bullets";
  alignment?: "left" | "center" | "right";
  emphasisWords?: string[];
  /** Premium decks: hero/two_column image column side (preview + export parity). */
  imagePlacement?: "left" | "right";
  /** Premium text-first slides: no support image; more copy (6–7 bullets). */
  textPrimary?: boolean;
  /** Bullet marker icon style for option-style bullet lists. */
  bulletMarker?: "circle" | "square" | "check" | "arrow";
  fontFamily?: string;
  fontWeight?: number;
  fontSize?: number;
};

export type RichTextRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
};

export type SlideContentSlide = {
  slideNumber: number;
  slideTitle: string;
  bullets: string[];
  keyMessage: string;
  speakerNotes: string;
  references: string[];
  /** Design intelligence (optional; added by `enhanceSlides`). */
  slideType?: DeckSlideType;
  subtitle?: string;
  /** Narrative paragraph synthesizing the slide (Gamma-style body copy). */
  description?: string;
  /** Short pull-quote / strapline (may mirror or sharpen keyMessage). */
  highlight?: string;
  visualPriority?: "low" | "medium" | "high";
  contentDensity?: "low" | "medium" | "high";
  /** Primary stock-image intent (exporter may merge with references). */
  imageQuery?: string;
  gammaStyle?: GammaStyleIntelligence;
  /** Optional rich title (keep `slideTitle` in sync). */
  titleRuns?: RichTextRun[];
  /** Per-bullet rich lines (parallel to `bullets`). */
  bulletRuns?: RichTextRun[][];
  /** Set by premium slide generator — design intelligence preserves layout, copy, and visuals. */
  premiumDeckIntent?: boolean;
  /** Premium generator: text-heavy vs visual column slide. */
  premiumContentMode?: "text_primary" | "visual_split";
  /** Slide Quality Enhancement Engine (post-layout). */
  qualityScore?: number;
  qualityClarity?: number;
  qualityEngagement?: number;
  qualityVisualBalance?: number;
  qualityVisualType?: "real-world" | "concept" | "data" | "abstract" | "process";
};

export type SlideContentOutput = {
  slides: SlideContentSlide[];
};

export type LayoutOutput = {
  slideDesigns: Array<{
    slideNumber: number;
    layoutType: "title" | "title_bullets" | "two_column" | "section_break" | "summary";
    elementOrder: string[];
    emphasis: "low" | "medium" | "high";
    visualHints: string[];
    // Agentic, coordinate-based render plan (used by exporter).
    visualPlan?: {
      elements: Array<{
        kind: "title" | "bullets" | "keyMessage" | "image";
        // PptxGenJS uses slide-relative inches for coordinates.
        x: number;
        y: number;
        w: number;
        h: number;
        imageQueryIndex?: number; // which entry of slide.content.references to use
        style?: {
          fontSize?: number;
          fontFace?: string;
          color?: string;
          bold?: boolean;
        };
      }>;
    };
  }>;
  globalTheme: {
    colorPalette: string[];
    typography: {
      fontFamily: string;
      headingWeight: number;
      bodyWeight: number;
    };
    spacingScale: number;
  };
};
