// Image moderation for the public canvas, using Claude.
import Anthropic from "npm:@anthropic-ai/sdk";

const PROMPT = `Analyze this image for content moderation. Check if it contains ANY of the following prohibited content:
1. Adult/sexual content (nudity, pornography, sexually suggestive)
2. Violence (gore, weapons being used violently, graphic injuries)
3. Hate symbols (nazi symbols, KKK imagery, extremist/hate group content)
4. Illegal content (drug use, weapons for sale)
5. Graphic or disturbing content

Set safe to false if any of these is present, with a reason of about five words. Otherwise set safe to true and leave reason empty.`;

const SCHEMA = {
  type: "object",
  properties: { safe: { type: "boolean" }, reason: { type: "string" } },
  required: ["safe", "reason"],
  additionalProperties: false,
};

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export type ModerationResult = { safe: boolean; reason?: string };

export async function moderateImage(imageDataUrl: string): Promise<ModerationResult> {
  const match = imageDataUrl.match(/^data:(image\/[\w.+-]+);base64,(.+)$/s);
  if (!match || !MEDIA_TYPES.includes(match[1])) {
    return { safe: false, reason: "Unsupported image format" };
  }

  // An outage shouldn't reject an image that may already be paid for, so outages allow it.
  try {
    const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
    const response = await client.beta.messages.create({
      model: Deno.env.get("AI_MODEL") ?? "claude-opus-5-5",
      max_tokens: 1024,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } },
          { type: "text", text: PROMPT },
        ],
      }],
      // deno-lint-ignore no-explicit-any
    } as any) as Anthropic.Beta.BetaMessage;

    if (response.stop_reason === "refusal") return { safe: false, reason: "Declined by moderation" };

    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new Error(`No text in response: ${response.stop_reason}`);
    const parsed = JSON.parse(text.text) as { safe: boolean; reason: string };
    console.log("Moderation result:", parsed);
    return { safe: parsed.safe === true, reason: parsed.reason || undefined };
  } catch (error) {
    // An image Claude can't read could still display in a browser, so it can't be allowed unchecked.
    if (error instanceof Anthropic.BadRequestError) {
      console.error("Moderation rejected unreadable image:", error.message);
      return { safe: false, reason: "Could not read image" };
    }
    console.error("Moderation error, allowing image:", error);
    return { safe: true };
  }
}
