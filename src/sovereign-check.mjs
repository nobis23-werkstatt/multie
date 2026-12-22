/**
 * multie — Sovereign Integral & Security Invariant Guard
 * Enforces a per-CLI flag allowlist, non-collusion (Jaccard token overlap),
 * and verifiable 4-stage epistemic triad synthesis.
 */

const SAFE_PROMPT_FILE_PATH = /^(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/]|[A-Za-z0-9._-])[^\0\r\n]*$/;

/**
 * Strict per-CLI allowlist. Unknown flags, unexpected values, and flag-like
 * positionals are rejected. `agy` additionally requires `--mode plan`.
 */
export const CLI_FLAG_ALLOWLIST = Object.freeze({
  claude: Object.freeze({
    switches: Object.freeze(["-p", "--bare", "--no-session-persistence"]),
    values: Object.freeze({
      "--tools": Object.freeze({
        pattern: /^$/,
        description: "exakt leerer String (alle Tools deaktiviert)"
      })
    }),
    maxPositionals: 0,
    required: Object.freeze([])
  }),
  grok: Object.freeze({
    switches: Object.freeze([
      "-p",
      "--no-auto-update",
      "--no-memory",
      "--no-subagents",
      "--no-plan",
      "--disable-web-search"
    ]),
    values: Object.freeze({
      "--tools": Object.freeze({
        pattern: /^$/,
        description: "exakt leerer String (alle Tools deaktiviert)"
      }),
      "--prompt-file": Object.freeze({
        pattern: SAFE_PROMPT_FILE_PATH,
        description: "Dateipfad ohne führendes '-' und ohne Steuerzeichen"
      })
    }),
    maxPositionals: 0,
    required: Object.freeze([])
  }),
  agy: Object.freeze({
    switches: Object.freeze(["-p", "--disable-slash-commands"]),
    values: Object.freeze({
      "--mode": Object.freeze({
        pattern: /^plan$/,
        description: "ausschließlich der Wert plan"
      })
    }),
    maxPositionals: 1,
    required: Object.freeze([{ flag: "--mode", value: "plan" }])
  })
});

function veto(message) {
  throw new Error(`[SECURITY_VETO] ${message}`);
}

function looksLikeFlag(text) {
  const trimmed = String(text).trim();
  return trimmed.startsWith("-");
}

function assertCleanArg(text, cli, { allowNewlines = false } = {}) {
  if (text.includes("\0")) {
    veto(`Ungültiges Argument für CLI "${cli}": NUL-Bytes sind verboten.`);
  }
  if (!allowNewlines && /[\r\n]/.test(text)) {
    veto(`Ungültiges Argument für CLI "${cli}": Zeilenumbrüche sind in Flags verboten.`);
  }
}

function consumeValueFlag(cli, spec, flag, inlineValue, args, index) {
  const rule = spec.values[flag];
  let value;
  let nextIndex = index;

  if (inlineValue !== null) {
    value = inlineValue;
  } else {
    if (index + 1 >= args.length) {
      veto(`CLI "${cli}": Flag "${flag}" benötigt einen Wert.`);
    }
    value = String(args[index + 1]);
    if (looksLikeFlag(value) && value !== "") {
      veto(
        `CLI "${cli}": Flag "${flag}" darf keinen Flag-Wert "${value}" erhalten.`
      );
    }
    nextIndex = index + 1;
  }

  assertCleanArg(value, cli);
  if (!rule.pattern.test(value)) {
    veto(
      `CLI "${cli}": Wert "${value}" für "${flag}" ist nicht erlaubt (${rule.description}).`
    );
  }
  return { value, nextIndex };
}

/**
 * Hard invariant: local CLIs may only be spawned with explicitly allowlisted flags.
 * @param {string} cli
 * @param {string[]} args
 */
export function assertSafeArgs(cli, args = []) {
  if (Array.isArray(cli)) {
    veto("CLI-Identität fehlt: assertSafeArgs(cli, args) mit Allowlist je CLI ist Pflicht.");
  }

  const cliId = String(cli || "").trim();
  const spec = CLI_FLAG_ALLOWLIST[cliId];
  if (!spec) {
    veto(`Unbekannte CLI "${cliId}": keine Allowlist definiert.`);
  }
  if (!Array.isArray(args)) {
    veto(`CLI "${cliId}": Argumente müssen ein Array sein.`);
  }

  const seen = new Set();
  const observedValues = new Map();
  let positionals = 0;

  for (let i = 0; i < args.length; i++) {
    const text = String(args[i]);

    if (text === "--") {
      veto(`CLI "${cliId}": Options-Terminator "--" ist nicht erlaubt.`);
    }

    if (looksLikeFlag(text)) {
      assertCleanArg(text, cliId);
      if (text !== text.trim()) {
        veto(`CLI "${cliId}": Flag "${text}" enthält führende oder folgende Leerzeichen.`);
      }

      let flag = text;
      let inlineValue = null;
      if (text.startsWith("--") && text.includes("=")) {
        const eq = text.indexOf("=");
        flag = text.slice(0, eq);
        inlineValue = text.slice(eq + 1);
      }

      if (seen.has(flag)) {
        veto(`CLI "${cliId}": Flag "${flag}" darf nur einmal vorkommen.`);
      }

      if (spec.switches.includes(flag)) {
        if (inlineValue !== null) {
          veto(`CLI "${cliId}": Schalter "${flag}" akzeptiert keinen Wert.`);
        }
        seen.add(flag);
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(spec.values, flag)) {
        const consumed = consumeValueFlag(cliId, spec, flag, inlineValue, args, i);
        seen.add(flag);
        observedValues.set(flag, consumed.value);
        i = consumed.nextIndex;
        continue;
      }

      veto(`CLI "${cliId}": Flag "${text}" steht nicht auf der Allowlist.`);
    }

    assertCleanArg(text, cliId, { allowNewlines: true });
    if (text !== text.trim() && looksLikeFlag(text.trim())) {
      veto(`CLI "${cliId}": Flag-Injection über Leerzeichen blockiert: "${text}".`);
    }
    if (spec.maxPositionals === 0) {
      veto(`CLI "${cliId}": Positionsargumente sind nicht erlaubt: "${text}".`);
    }
    if (looksLikeFlag(text) || text.trim() === "") {
      veto(`CLI "${cliId}": Positionsargument "${text}" ist ungültig.`);
    }
    positionals += 1;
    if (positionals > spec.maxPositionals) {
      veto(`CLI "${cliId}": zu viele Positionsargumente.`);
    }
  }

  for (const req of spec.required) {
    if (!seen.has(req.flag) || observedValues.get(req.flag) !== req.value) {
      veto(
        `CLI "${cliId}": verbindliches Flag "${req.flag} ${req.value}" fehlt oder hat einen anderen Wert.`
      );
    }
  }

  return true;
}

/**
 * Tokenize German/English technical prose into normalized 3+ char stems.
 * @param {string} text
 * @returns {Set<string>}
 */
export function tokenize(text = "") {
  const cleaned = String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, " ");
  const tokens = cleaned
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(tokens);
}

/**
 * Compute Jaccard similarity between two texts in [0, 1].
 * @param {string} a
 * @param {string} b
 */
export function jaccardSimilarity(a = "", b = "") {
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

/**
 * Evaluate a Triad round (Debate or Parallel) via Sovereign Integral rules:
 * - Zero empty outputs
 * - Low echo-chamber collusion between independent roles (< maxOverlap)
 * - Meaningful synthesis refinement over raw unedited draft
 */
export function evaluateTriad({
  draft = "",
  critique = "",
  audit = "",
  synthesis = "",
  maxOverlap = 0.72
} = {}) {
  const stages = {
    draft: String(draft).trim(),
    critique: String(critique).trim(),
    audit: String(audit).trim(),
    synthesis: String(synthesis).trim()
  };

  const missing = Object.entries(stages)
    .filter(([, v]) => v.length < 12)
    .map(([k]) => k);

  if (missing.length > 0) {
    return {
      decision: "VETO_REJECT",
      iSi: 0,
      reason: `Unvollständige Triaden-Stufen: ${missing.join(", ")}`,
      overlaps: {},
      stagesReady: false
    };
  }

  const draftCritiqueOverlap = jaccardSimilarity(stages.draft, stages.critique);
  const critiqueAuditOverlap = jaccardSimilarity(stages.critique, stages.audit);
  const draftSynthesisOverlap = jaccardSimilarity(stages.draft, stages.synthesis);

  const maxIndependentOverlap = Math.max(draftCritiqueOverlap, critiqueAuditOverlap);
  const collusionDetected = maxIndependentOverlap >= maxOverlap;
  const rubberStamped = draftSynthesisOverlap >= 0.94;

  // Epistemic Independence Score: rewards low overlap between independent agents
  const independence = Math.max(0, Math.min(1, 1 - maxIndependentOverlap * 0.85));
  // Synthesis Integration Score: neither verbatim copy (1.0) nor unrelated hallucination (0.0)
  const integration = rubberStamped
    ? 0.35
    : Math.max(0.5, Math.min(1, 1 - Math.abs(draftSynthesisOverlap - 0.42)));
  // Audit Grounding Score: ensures substantive verification output
  const grounding = Math.min(1, stages.audit.length / 120);

  const rawIsi = 0.4 * independence + 0.35 * integration + 0.25 * grounding;
  const iSi = Number((collusionDetected ? rawIsi * 0.55 : rawIsi).toFixed(4));

  let decision = "SOVEREIGN_COMMIT";
  let reason = "Epistemische Triade unabhängig geprüft und konsolidiert.";

  if (collusionDetected) {
    decision = "VETO_REJECT";
    reason = `Echo-Kammer / Kollusion erkannt (Jaccard ${maxIndependentOverlap} >= ${maxOverlap}).`;
  } else if (rubberStamped || iSi < 0.65) {
    decision = "NEEDS_SHARPENING";
    reason = rubberStamped
      ? "Endfassung übernimmt Entwurf nahezu unverändert (Rubber-Stamp-Warnung)."
      : `Souveränes Integral unter Schwellwert (I_SI=${iSi} < 0.65).`;
  }

  return {
    decision,
    iSi,
    reason,
    stagesReady: true,
    overlaps: {
      draftCritique: draftCritiqueOverlap,
      critiqueAudit: critiqueAuditOverlap,
      draftSynthesis: draftSynthesisOverlap
    }
  };
}
