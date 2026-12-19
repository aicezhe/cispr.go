// Request parameters for the description and price calls, per model, from Anthropic's API docs (checked for this change):
//  - Claude Sonnet 5.5: sampling parameters with non-default values (temperature, top_p, top_k) return HTTP 400, so none are sent.
//    Thinking is ON by default (adaptive) and `thinking: {type: "disabled"}` is a 400; the way to turn it off is
//    `{type: "between_tools"}` (accepted at effort "high" or below, no other field; effort is left at its default, "high"),
//    so the small max_tokens is not eaten by thinking. Forced tool_choice ("any"/"tool") is a 400: "auto" is used, and the prompt ends
//    with "Answer by calling the tool". A reply without the tool call is treated as "no answer" by the validators.
//  - Claude Haiku 5.5: same sampling rule; thinking is on by default, `disabled` is accepted at effort "high" or below (default is "medium").
//  - Any other model: nothing about thinking is sent (its default applies) and tool_choice is "auto".
export type ModelParams = { thinking?: { type: string }; tool_choice: { type: "auto" } | { type: "tool"; name: string } };

export function modelParams(model: string, toolName: string): ModelParams {
  if (/^claude-sonnet-5-5\b/.test(model)) return { thinking: { type: "between_tools" }, tool_choice: { type: "auto" } };
  if (/^claude-haiku-5-5\b/.test(model)) return { thinking: { type: "disabled" }, tool_choice: { type: "tool", name: toolName } };
  return { tool_choice: { type: "auto" } };
}

// Estimated USD per million tokens (input, output) when no DESCRIPTION_PRICE_IN / DESCRIPTION_PRICE_OUT override is set.
export const DEFAULT_PRICE_IN = 2;
export const DEFAULT_PRICE_OUT = 10;
const MODEL_PRICES: Record<string, [number, number]> = { "claude-haiku-5-5": [0.1, 0.5] }; // up to 100K tokens a prompt
export function modelPrices(env: Record<string, string | undefined>, model?: string): [number, number] {
  const known = model ? MODEL_PRICES[model] : undefined;
  return [Number(env.DESCRIPTION_PRICE_IN) || known?.[0] || DEFAULT_PRICE_IN, Number(env.DESCRIPTION_PRICE_OUT) || known?.[1] || DEFAULT_PRICE_OUT];
}
