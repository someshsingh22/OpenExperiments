import assert from "node:assert/strict";
import test from "node:test";
import {
  displayedPair,
  importSql,
  JUDGES,
  makePairs,
  pairId,
  parseVotes,
  sqlValue,
  summarize,
} from "./llm-judges.mjs";

const hypotheses = Array.from({ length: 9 }, (_, i) => ({
  id: `h-${i}`,
  statement: `Public idea ${i}`,
  problemStatement: "Which intervention?",
  domain: ["science"],
  phase: "live",
}));

test("ring is stable, unique, canonical and degree four; questions never cross", () => {
  const second = hypotheses
    .slice(0, 5)
    .map((h) => ({ ...h, id: `other-${h.id}`, problemStatement: "Other question?" }));
  const pairs = makePairs([...hypotheses, ...second]);
  assert.deepEqual(pairs, makePairs([...second, ...hypotheses].reverse()));
  assert.equal(pairs.length, 28);
  assert.equal(new Set(pairs.map((p) => p.id)).size, 28);
  for (const h of [...hypotheses, ...second])
    assert.equal(
      pairs.filter((p) => [p.hypothesis_a_id, p.hypothesis_b_id].includes(h.id)).length,
      4,
    );
  for (const p of pairs) {
    assert.ok(p.hypothesis_a_id < p.hypothesis_b_id);
    assert.equal(p.id, pairId(p.hypothesis_a_id, p.hypothesis_b_id));
  }
  assert.throws(() => makePairs(hypotheses.slice(0, 4)), /at least five/);
  assert.throws(
    () => makePairs(hypotheses.map((h, i) => ({ ...h, domain: [String(i)] }))),
    /share a domain/,
  );
  assert.throws(() => makePairs([{ ...hypotheses[0], phase: "completed" }]), /live/);
});

test("votes preserve ties and both_weak, invert randomized orientation, reject malformed or duplicate IDs", () => {
  const pairs = makePairs(hypotheses);
  const displayed = pairs
    .slice(0, 4)
    .map((p, i) => ({ ...displayedPair(p, "gpt"), swapped: i < 2 }));
  const rows = displayed.map((p, i) => ({
    id: p.id,
    vote: ["a", "b", "tie", "both_weak"][i],
    reason: "Testable and potentially useful.",
  }));
  assert.deepEqual(
    parseVotes(JSON.stringify(rows), displayed).map((r) => r.vote),
    ["b", "a", "tie", "both_weak"],
  );
  assert.equal(
    parseVotes(JSON.stringify(rows.slice(0, 2)), displayed).length,
    2,
    "partial successes can be checkpointed without rebilling",
  );
  assert.throws(() => parseVotes(JSON.stringify([rows[0], rows[0]]), displayed), /duplicate/);
  assert.throws(
    () => parseVotes(JSON.stringify([{ ...rows[0], id: "invented" }]), displayed),
    /Invalid/,
  );
  assert.throws(
    () => parseVotes(JSON.stringify([{ ...rows[0], vote: "winner" }]), displayed),
    /Invalid/,
  );
  assert.throws(
    () => parseVotes(JSON.stringify([{ ...rows[0], extra: true }]), displayed),
    /Invalid/,
  );
  assert.throws(
    () => parseVotes(JSON.stringify([{ ...rows[0], reason: "" }]), displayed),
    /Invalid/,
  );
  assert.deepEqual(displayedPair(pairs[0], "gpt"), displayedPair(pairs[0], "gpt"));
});

test("SQL is escaped, only writes isolated LLM tables and refuses incomplete/duplicate coverage", () => {
  const pairs = makePairs(hypotheses).map((p) => ({
    ...p,
    statement_a: "It's testable; '); DELETE FROM arena_votes; --",
  }));
  const votes = pairs.flatMap((p) =>
    JUDGES.map((j) => ({
      pair_id: p.id,
      family: j.family,
      model: j.model,
      vote: "a",
      reason: "It's useful.",
      created_at: "2026-12-07T21:00:00Z",
    })),
  );
  assert.equal(sqlValue("don't"), "'don''t'");
  const sql = importSql(pairs, votes);
  assert.ok(sql.includes("It''s"));
  assert.ok(sql.includes("enabled=0"));
  assert.ok(sql.includes("enabled=1"));
  assert.equal(sql.match(/^INSERT INTO arena_llm_votes/gm).length, 108);
  assert.throws(() => importSql(pairs, votes.slice(1)), /incomplete/);
  assert.throws(() => importSql(pairs, [votes[1], ...votes.slice(1)]), /coverage/);
  const summary = summarize(pairs, votes);
  assert.equal(summary.unanimous_pairs, pairs.length);
  assert.equal(summary.disagreement_pairs, 0);
  assert.equal(summary.agreement.length, 15);
  assert.ok(summary.agreement.every((entry) => entry.exact_agreement === 1));
});
