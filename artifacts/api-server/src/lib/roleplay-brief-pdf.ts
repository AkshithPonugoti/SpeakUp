import PDFDocument from "pdfkit";
import {
  boundRoleplayBriefText,
  ROLEPLAY_AUDIO_NOTICE,
  ROLEPLAY_BRIEF_LIMITS,
  type RoleplayBrief,
} from "./roleplay-brief";

const INK = "#29241F";
const MUTED = "#6C6259";
const AMBER = "#A96125";
const NOTICE = "#FFF2E5";
export const MAX_ROLEPLAY_BRIEF_PDF_BYTES = 10 * 1024 * 1024;

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Unavailable";
}

function displayLatency(
  milliseconds: number | null,
  origin: "prompt_display" | "speech_end" | null,
) {
  if (milliseconds === null || origin === null) return "Unavailable";
  const duration =
    milliseconds < 1_000
      ? `${milliseconds} ms`
      : `${Number((milliseconds / 1_000).toFixed(1))} seconds`;
  return `${duration} from ${origin === "speech_end" ? "coach speech ending" : "prompt display"}`;
}

export function createRoleplayBriefPdf(brief: RoleplayBrief): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const fixedDate = new Date("2000-01-01T00:00:00.000Z");
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 52, bottom: 60, left: 52, right: 52 },
      bufferPages: true,
      info: {
        Title: "SpeakUp Roleplay Brief",
        Author: "SpeakUp",
        Subject: "Private Roleplay practice export",
        Creator: "SpeakUp",
        Producer: "SpeakUp",
        CreationDate: fixedDate,
        ModDate: fixedDate,
      },
    });
    const chunks: Buffer[] = [];
    let outputBytes = 0;
    doc.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes <= MAX_ROLEPLAY_BRIEF_PDF_BYTES) chunks.push(chunk);
    });
    doc.on("end", () => {
      if (outputBytes > MAX_ROLEPLAY_BRIEF_PDF_BYTES) {
        reject(new RangeError("Roleplay brief PDF exceeds the export limit."));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    doc.on("error", reject);
    try {
      const customFont = process.env.REPORT_FONT_PATH;
      if (customFont) doc.registerFont("RoleplayBrief", customFont);
      const regular = customFont ? "RoleplayBrief" : "Helvetica";
      const bold = customFont ? "RoleplayBrief" : "Helvetica-Bold";
      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;
      const bottom = () => doc.page.height - doc.page.margins.bottom;
      const clean = (value: unknown, maximumBytes: number) =>
        boundRoleplayBriefText(value, maximumBytes) || "Unavailable";
      const ensureSpace = (height: number) => {
        if (doc.y + height > bottom()) doc.addPage();
      };
      const pageAccent = () => {
        doc
          .save()
          .strokeColor(AMBER)
          .lineWidth(3)
          .moveTo(left, 30)
          .lineTo(left + 44, 30)
          .stroke()
          .restore();
      };
      doc.on("pageAdded", pageAccent);
      pageAccent();
      const body = (value: unknown, maximumBytes: number) => {
        doc
          .font(regular)
          .fontSize(10.5)
          .fillColor(INK)
          .text(clean(value, maximumBytes), left, doc.y, {
            width,
            lineGap: 3,
            paragraphGap: 5,
          });
        doc.moveDown(0.55);
      };
      const section = (title: string) => {
        ensureSpace(58);
        doc
          .moveDown(0.6)
          .font(bold)
          .fontSize(15)
          .fillColor(AMBER)
          .text(title, left, doc.y, { width });
        doc.moveDown(0.55);
      };
      const label = (title: string) => {
        ensureSpace(34);
        doc
          .font(bold)
          .fontSize(10.5)
          .fillColor(INK)
          .text(title, left, doc.y, { width });
        doc.moveDown(0.25);
      };
      const list = (title: string, values: readonly string[] | undefined) => {
        label(title);
        if (!values?.length) {
          body("None saved.", 100);
          return;
        }
        for (const value of values.slice(0, ROLEPLAY_BRIEF_LIMITS.listItems))
          body(
            `- ${clean(value, ROLEPLAY_BRIEF_LIMITS.listItemBytes)}`,
            ROLEPLAY_BRIEF_LIMITS.listItemBytes + 2,
          );
      };

      doc
        .font(bold)
        .fontSize(11)
        .fillColor(AMBER)
        .text("SPEAKUP / ROLEPLAY BRIEF", left, doc.y, {
          width,
          characterSpacing: 1,
        });
      doc
        .moveDown(0.9)
        .font(bold)
        .fontSize(25)
        .fillColor(INK)
        .text(
          clean(brief.scenario, ROLEPLAY_BRIEF_LIMITS.scenarioBytes),
          left,
          doc.y,
          { width, lineGap: 4 },
        );
      doc
        .moveDown(0.55)
        .font(regular)
        .fontSize(10)
        .fillColor(MUTED)
        .text(
          `Mode: ${clean(brief.mode, ROLEPLAY_BRIEF_LIMITS.modeBytes)}  |  Saved: ${displayDate(brief.savedAt)}`,
          left,
          doc.y,
          { width },
        );
      doc.moveDown(0.8);

      ensureSpace(100);
      const noticeHeight =
        doc
          .font(regular)
          .fontSize(9.5)
          .heightOfString(ROLEPLAY_AUDIO_NOTICE, { width: width - 28 }) + 43;
      const noticeY = doc.y;
      doc.roundedRect(left, noticeY, width, noticeHeight, 10).fill(NOTICE);
      doc
        .font(bold)
        .fontSize(10.5)
        .fillColor(AMBER)
        .text("AUDIO AND TRANSCRIPTION NOTICE", left + 14, noticeY + 12, {
          width: width - 28,
        });
      doc
        .moveDown(0.35)
        .font(regular)
        .fontSize(9.5)
        .fillColor(INK)
        .text(ROLEPLAY_AUDIO_NOTICE, left + 14, doc.y, {
          width: width - 28,
          lineGap: 2,
        });
      doc.x = left;
      doc.y = noticeY + noticeHeight + 8;

      section("Saved context");
      body(
        `Audience: ${clean(brief.context?.audience, ROLEPLAY_BRIEF_LIMITS.contextBytes)}\nJob role: ${clean(brief.context?.jobRole, ROLEPLAY_BRIEF_LIMITS.contextBytes)}\nPurpose: ${clean(brief.context?.purpose, ROLEPLAY_BRIEF_LIMITS.contextBytes)}\nTime limit: ${typeof brief.context?.timeLimitSeconds === "number" ? `${Math.max(0, Math.min(86_400, Math.round(brief.context.timeLimitSeconds)))} seconds` : "Unavailable"}`,
        ROLEPLAY_BRIEF_LIMITS.contextBytes * 3 + 160,
      );

      section("Conversation");
      for (const [index, turn] of (brief.turns ?? [])
        .slice(0, ROLEPLAY_BRIEF_LIMITS.turns)
        .entries()) {
        label(`Prompt ${index + 1}`);
        body(turn.prompt, ROLEPLAY_BRIEF_LIMITS.promptBytes);
        const source =
          turn.sourceLabel === "Recorded reply transcript"
            ? "Recorded reply transcript"
            : "Typed reply";
        label(`Learner answer / ${source}`);
        body(turn.learnerAnswer, ROLEPLAY_BRIEF_LIMITS.answerBytes);
        doc
          .font(regular)
          .fontSize(9)
          .fillColor(MUTED)
          .text(
            `Response latency: ${displayLatency(turn.responseLatencyMs, turn.latencyOrigin)}`,
            left,
            doc.y,
            { width },
          );
        doc
          .moveDown(0.2)
          .font(regular)
          .fontSize(8.5)
          .fillColor(MUTED)
          .text("Interaction timing is an estimate, not a performance score.", left, doc.y, { width });
        doc.moveDown(0.8);
      }

      section("Final summary");
      body(brief.finalSummary?.summary, ROLEPLAY_BRIEF_LIMITS.summaryBytes);
      label("Scores");
      const scores = brief.finalSummary?.scores;
      if (scores) {
        const score = (value: number) =>
          Number.isFinite(value) && value >= 0 && value <= 100
            ? value
            : "Unavailable";
        body(
          `Relevance: ${score(scores.relevance)}/100  |  Structure: ${score(scores.structure)}/100  |  Responsiveness: ${score(scores.responsiveness)}/100`,
          220,
        );
      } else {
        body("Scores unavailable.", 100);
      }
      list("Strengths", brief.finalSummary?.strengths);
      list("Improvements", brief.finalSummary?.improvements);
      label("Assessment limitation");
      body(
        brief.finalSummary?.limitation,
        ROLEPLAY_BRIEF_LIMITS.limitationBytes,
      );

      const pages = doc.bufferedPageRange();
      for (
        let index = pages.start;
        index < pages.start + pages.count;
        index++
      ) {
        doc.switchToPage(index);
        doc
          .save()
          .strokeColor("#E8DFD5")
          .lineWidth(0.5)
          .moveTo(left, doc.page.height - 46)
          .lineTo(left + width, doc.page.height - 46)
          .stroke()
          .restore();
        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc
          .font(regular)
          .fontSize(8)
          .fillColor(MUTED)
          .text(
            `SpeakUp  |  Private Roleplay brief  |  Page ${index + 1} of ${pages.count}`,
            left,
            doc.page.height - 35,
            { width, align: "right", lineBreak: false },
          );
        doc.page.margins.bottom = bottomMargin;
      }
      doc.end();
    } catch (error) {
      doc.destroy();
      reject(error);
    }
  });
}
