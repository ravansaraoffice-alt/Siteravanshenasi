/**
 * Mana collaboration experiment — protocol v0.6
 *
 * Pure planning/recording utilities only.
 * This module does not call AI, fetch, access secrets, or perform network I/O.
 * Live execution must remain disabled until the approved prompt texts and
 * model-role mappings are bound and independently reviewed.
 */

export const PROTOCOL = Object.freeze({
  version: "0.6",
  messageCount: 12,
  conditions: Object.freeze(["A", "B", "C", "D1", "D2", "E"]),
  conditionOrder: Object.freeze(["A", "C", "D2", "B", "E", "D1"]),
  modelParameters: Object.freeze({
    temperature: 0.2,
    top_p: 1.0,
    seed: 42,
    thinking: "off"
  }),
  models: Object.freeze({
    mana: "@cf/google/gemma-4-26b-a4b-it",
    companion: "@cf/zai-org/glm-4.7-flash"
  }),
  maxTokens: Object.freeze({
    independent: 500,
    initialAnalysis: 500,
    mutualCritique: 350,
    revision: 500,
    selfCritique: 350,
    postSelfCritiqueFinal: 700,
    blindSynthesis: 700
  }),
  expected: Object.freeze({
    finalOutputs: 72,
    modelCalls: 216,
    callsPerMessage: 18
  })
});

const role = (step, actor, maxTokens, promptKey, extra = {}) =>
  Object.freeze({ step, actor, maxTokens, promptKey, ...extra });

/**
 * Actor labels are logical roles, not necessarily model IDs.
 * The synthesis actor is deliberately marked "blind-aggregator":
 * the actual model assignment must be bound before live execution.
 */
export const CONDITION_CALLS = Object.freeze({
  A: Object.freeze([
    role("independent_final", "mana", 500, "A_MANA_INDEPENDENT")
  ]),
  B: Object.freeze([
    role("independent_final", "companion", 500, "B_COMPANION_INDEPENDENT")
  ]),
  C: Object.freeze([
    role("initial_analysis", "mana", 500, "C_MANA_INITIAL"),
    role("initial_analysis", "companion", 500, "C_COMPANION_INITIAL"),
    role("mutual_critique", "mana", 350, "C_MANA_CRITIQUES_COMPANION", { target: "companion_initial" }),
    role("mutual_critique", "companion", 350, "C_COMPANION_CRITIQUES_MANA", { target: "mana_initial" }),
    role("revision", "mana", 500, "C_MANA_REVISION"),
    role("revision", "companion", 500, "C_COMPANION_REVISION"),
    role("blind_synthesis", "blind-aggregator", 700, "C_BLIND_SYNTHESIS", { anonymizeModelNames: true })
  ]),
  D1: Object.freeze([
    role("initial_analysis", "D1-self-critic", 500, "D1_INITIAL"),
    role("self_critique", "D1-self-critic", 350, "D1_SELF_CRITIQUE"),
    role("post_self_critique_final", "D1-self-critic", 700, "D1_FINAL")
  ]),
  D2: Object.freeze([
    role("initial_analysis", "D2-self-critic", 500, "D2_INITIAL"),
    role("self_critique", "D2-self-critic", 350, "D2_SELF_CRITIQUE"),
    role("post_self_critique_final", "D2-self-critic", 700, "D2_FINAL")
  ]),
  E: Object.freeze([
    role("initial_analysis", "mana", 500, "E_MANA_INITIAL"),
    role("initial_analysis", "companion", 500, "E_COMPANION_INITIAL"),
    role("blind_synthesis", "blind-aggregator", 700, "E_BLIND_SYNTHESIS", { anonymizeModelNames: true })
  ])
});

export const REQUIRED_RECORD_FIELDS = Object.freeze([
  "protocol_version",
  "message_id",
  "condition",
  "cell_id",
  "call_id",
  "step",
  "actor",
  "model_id",
  "model_version",
  "prompt_version",
  "requested_parameters",
  "parameter_support",
  "thinking_status",
  "max_tokens",
  "finish_reason",
  "truncation_flag",
  "started_at",
  "completed_at"
]);

const rotate = (items, offset) =>
  items.map((_, index) => items[(index + offset) % items.length]);

/**
 * Creates a deterministic plan for 12 messages.
 * Message IDs and prompt contents are supplied by the separately approved
 * dataset; this module intentionally does not invent or embed message text.
 */
export function buildExecutionPlan(messageIds) {
  if (!Array.isArray(messageIds) || messageIds.length !== PROTOCOL.messageCount) {
    throw new TypeError("Exactly 12 approved message IDs are required.");
  }
  if (new Set(messageIds).size !== messageIds.length ||
      messageIds.some(id => typeof id !== "string" || !id.trim())) {
    throw new TypeError("Message IDs must be 12 unique non-empty strings.");
  }

  const calls = [];
  const cells = [];
  messageIds.forEach((messageId, messageIndex) => {
    const order = rotate(PROTOCOL.conditionOrder, messageIndex % PROTOCOL.conditionOrder.length);
    for (const condition of order) {
      const cellId = `${messageId}-${condition}`;
      cells.push({ messageId, condition, cellId });
      CONDITION_CALLS[condition].forEach((spec, callIndex) => {
        calls.push({
          protocolVersion: PROTOCOL.version,
          messageId,
          condition,
          cellId,
          callId: `${cellId}-${String(callIndex + 1).padStart(2, "0")}`,
          orderIndex: calls.length + 1,
          ...spec
        });
      });
    }
  });

  const finalOutputs = cells.length;
  if (calls.length !== PROTOCOL.expected.modelCalls ||
      finalOutputs !== PROTOCOL.expected.finalOutputs) {
    throw new Error("Protocol plan count mismatch; execution is blocked.");
  }
  return Object.freeze({
    protocolVersion: PROTOCOL.version,
    messageCount: messageIds.length,
    cellCount: cells.length,
    finalOutputs,
    modelCalls: calls.length,
    cells: Object.freeze(cells),
    calls: Object.freeze(calls)
  });
}

/**
 * Truncation must be classified from the provider's actual finish reason
 * and/or token usage metadata, not inferred only from response length.
 */
export function classifyTruncation({ finishReason, outputTokens, maxTokens }) {
  const normalized = String(finishReason || "").toLowerCase();
  const knownLimitReasons = new Set(["length", "max_tokens", "max_output_tokens"]);
  const knownCompleteReasons = new Set(["stop", "eos", "end_turn", "completed", "stop_sequence"]);
  if (knownLimitReasons.has(normalized)) return "yes";
  if (knownCompleteReasons.has(normalized)) return "no";
  if (Number.isFinite(outputTokens) && Number.isFinite(maxTokens) &&
      outputTokens >= maxTokens) return "yes";
  // Missing or provider-specific metadata is not evidence of a complete answer.
  return "unknown";
}

export function validateCallRecord(record) {
  const missing = REQUIRED_RECORD_FIELDS.filter(
    field => record?.[field] === undefined || record?.[field] === null
  );
  return Object.freeze({ valid: missing.length === 0, missing });
}
