// The Gomi Homies world scoreboard: rules and storage. The web address is in ../functions/scores.mts.
//
// Every player has one record (player/<id>) and one board entry whose *name* holds everything a
// ranking needs, so listing the entries is enough to build a board and nobody's write can
// overwrite another player's.
//   <game>/board/<language>/<10^10 - score>-<time>-<public id>-<nickname number>
// The phone keeps a random secret key. Only a hash of it is stored, so the stored data can't be
// used to change or delete someone's score.
import { createHash } from "node:crypto";

export interface Store {
  get(key: string, opts: { type: "json" }): Promise<any>;
  set(key: string, value: string): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  list(opts: { prefix: string }): Promise<{ blobs: { key: string }[] }>;
}
export interface Run { score: number; caught: number; wave: number; secs: number }
interface Entry { key: string; score: number; at: number; pub: string; n: number; lang: string }

export const GAMES = ["surf"];
/** Simplified and Traditional Chinese share a board. */
export const LANGS = ["en", "ja", "zh", "es", "pt", "ne", "my", "bn"];
export const NAMES = 60000;
const TOP = 50;
const FLIP = 10_000_000_000;

export class Refused extends Error {}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function boardLang(lang: unknown): string {
  const l = String(lang ?? "").split("-")[0];
  if (!LANGS.includes(l)) throw new Refused("lang");
  return l;
}

/** Could Gomi Trash Adventures have produced this run? Generous, so an honest score is never refused.
 *  The sea tops out near 2.6 beats a second. A catch is worth at most 100, a new wave 50, and the
 *  sparkles and dodges in between only a few points each. */
export function plausible(r: any): r is Run {
  return !!r && whole(r.score, 1, 5_000_000) && whole(r.caught, 0, 100_000) && whole(r.wave, 1, 10_000) && whole(r.secs, 1, 6 * 3600) &&
    r.caught <= 5 + r.secs * 3 && r.wave <= 2 + r.secs / 4 && r.score <= r.caught * 100 + r.wave * 50 + r.secs * 30 + 50;
}

function ids(key: unknown) {
  if (typeof key !== "string" || !/^[0-9a-f-]{32,40}$/i.test(key)) throw new Refused("key");
  const id = sha("player:" + key);
  return { id, pub: sha("public:" + key).slice(0, 12) };
}

const entryKey = (game: string, p: { lang: string; score: number; at: number; n: number }, pub: string) =>
  `${game}/board/${p.lang}/${String(FLIP - p.score).padStart(11, "0")}-${p.at.toString(36).padStart(9, "0")}-${pub}-${p.n}`;

function parse(key: string): Entry | null {
  const m = /^\w+\/board\/(\w+)\/(\d+)-(\w+)-([0-9a-f]+)-(\d+)$/.exec(key);
  return m && { key, lang: m[1], score: FLIP - Number(m[2]), at: parseInt(m[3], 36), pub: m[4], n: Number(m[5]) };
}

async function entries(store: Store, game: string): Promise<Entry[]> {
  const { blobs } = await store.list({ prefix: `${game}/board/` });
  const all = blobs.map((b) => parse(b.key)).filter((e): e is Entry => !!e);
  all.sort((a, b) => b.score - a.score || a.at - b.at || (a.pub < b.pub ? -1 : 1));
  // a move that was cut off half way can leave an old entry behind: only a player's best one counts
  const seen = new Set<string>();
  return all.filter((e) => !seen.has(e.pub) && seen.add(e.pub));
}

function board(list: Entry[], pub?: string) {
  const i = pub ? list.findIndex((e) => e.pub === pub) : -1;
  const row = (e: Entry, r: number) => ({ rank: r + 1, n: e.n, score: e.score, lang: e.lang, ...(e.pub === pub ? { me: true } : {}) });
  return { total: list.length, top: list.slice(0, TOP).map(row), me: i < 0 ? null : row(list[i], i) };
}

/** Both boards: the player's language and everyone. */
export async function read(store: Store, game: string, lang: unknown, pub?: string) {
  if (!GAMES.includes(game)) throw new Refused("game");
  const l = boardLang(lang), all = await entries(store, game);
  return { lang: l, mine: board(all.filter((e) => e.lang === l), pub), all: board(all, pub) };
}

/** Keep a player's best score. Sending an old or lower one again changes nothing but the name and language. */
export async function submit(store: Store, b: any, now = Date.now()) {
  if (!GAMES.includes(b?.game)) throw new Refused("game");
  const { id, pub } = ids(b.key), lang = boardLang(b.lang);
  if (!whole(b.n, 0, NAMES - 1)) throw new Refused("name");
  if (!plausible(b.run)) throw new Refused("run");
  const at = `${b.game}/player/${id}`, old = await store.get(at, { type: "json" });
  const better = !old || b.run.score > old.score;
  const next = { n: b.n, lang, score: better ? b.run.score : old.score, at: better ? now : old.at };
  const to = entryKey(b.game, next, pub), from = old && entryKey(b.game, old, pub);
  if (to !== from) {
    await store.set(to, "1");
    await store.setJSON(at, next);
    if (from) await store.delete(from);
  }
  return { pub, best: next.score, ...(await read(store, b.game, lang, pub)) };
}

/** Delete everything kept about a player. */
export async function leave(store: Store, b: any) {
  const { id, pub } = ids(b?.key);
  for (const game of GAMES) {
    const { blobs } = await store.list({ prefix: `${game}/board/` });
    for (const { key } of blobs) if (parse(key)?.pub === pub) await store.delete(key);
    await store.delete(`${game}/player/${id}`);
  }
  return { left: true };
}
