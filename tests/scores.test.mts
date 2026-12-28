import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import { leave, plausible, read, submit } from "../netlify/lib/scores.mts";

// a real Blobs server on this machine, so the storage calls are tested too
let server: BlobsServer, dir: string, port: number, n = 0;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "scores-"));
  server = new BlobsServer({ directory: dir, token: "t" });
  ({ port } = await server.start());
});
after(async () => { await server.stop(); await rm(dir, { recursive: true }); });
const fresh = () => getStore({ name: `t${n++}`, siteID: "s", token: "t", edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, consistency: "strong" }) as any;

const run = (score: number) => ({ score, caught: Math.ceil(score / 50), wave: 3, secs: Math.max(20, Math.ceil(score / 50)) });
const play = (key: string, score: number, lang = "en", name = 482) => ({ game: "surf", key, n: name, lang, run: run(score) });

test("ranks by language and overall, ties go to whoever was first", async () => {
  const s = fresh(), [a, b, c, d] = [0, 0, 0, 0].map(() => randomUUID());
  await submit(s, play(a, 500, "en", 1), 1000);
  await submit(s, play(b, 900, "ja", 2), 2000);
  await submit(s, play(c, 10000, "zh-Hans", 3), 3000);
  const r = await submit(s, play(d, 500, "en", 4), 4000);
  assert.deepEqual(r.all.top.map((e: any) => e.n), [3, 2, 1, 4]);
  assert.deepEqual(r.mine.top.map((e: any) => e.n), [1, 4]);
  assert.equal(r.all.me!.rank, 4);
  assert.equal(r.mine.me!.rank, 2);
  assert.equal((await read(s, "surf", "zh-Hant")).mine.total, 1);
});

test("keeps only the best score, and one place per player", async () => {
  const s = fresh(), a = randomUUID();
  await submit(s, play(a, 500));
  assert.equal((await submit(s, play(a, 300))).best, 500);
  const r = await submit(s, play(a, 800));
  assert.equal(r.all.total, 1);
  assert.equal(r.all.top[0].score, 800);
  const moved = await submit(s, play(a, 800, "ja"));
  assert.equal(moved.lang, "ja");
  assert.equal(moved.mine.total, 1);
  assert.equal((await read(s, "surf", "en")).mine.total, 0);
});

test("leaving deletes everything, and only for the phone that holds the key", async () => {
  const s = fresh(), a = randomUUID(), b = randomUUID();
  await submit(s, play(a, 500));
  await submit(s, play(b, 600));
  await leave(s, { key: randomUUID() });
  assert.equal((await read(s, "surf", "en")).all.total, 2);
  await leave(s, { key: a });
  const { blobs } = await s.list();
  assert.equal(blobs.length, 2); // b's record and place
  assert.equal((await read(s, "surf", "en")).all.top[0].score, 600);
});

test("the secret key and the player's record never show on a board", async () => {
  const s = fresh(), a = randomUUID();
  const { pub } = await submit(s, play(a, 500));
  const other = JSON.stringify(await read(s, "surf", "en"));
  assert.ok(!other.includes(a) && !other.includes(pub));
  assert.ok(!JSON.stringify(await s.list()).includes(a));
});

test("a player outside the top 50 still sees their rank", async () => {
  const s = fresh();
  for (let i = 0; i < 55; i++) await submit(s, play(randomUUID(), 1000 + i));
  const r = await submit(s, play(randomUUID(), 100));
  assert.equal(r.all.top.length, 50);
  assert.equal(r.all.me!.rank, 56);
});

test("refuses impossible scores and bad input", async () => {
  const s = fresh(), a = randomUUID();
  assert.ok(plausible({ score: 1, caught: 0, wave: 1, secs: 3 }));
  assert.ok(!plausible({ score: 999999, caught: 10, wave: 2, secs: 30 }));
  assert.ok(!plausible({ score: 5000, caught: 900, wave: 2, secs: 30 }));
  assert.ok(!plausible({ score: 10.5, caught: 1, wave: 1, secs: 9 }));
  for (const bad of [{ lang: "xx" }, { n: 60000 }, { n: "hi" }, { key: "me" }, { key: "../../x" }, { game: "../x" }, { run: null }])
    await assert.rejects(submit(s, { ...play(a, 500), ...bad }), { constructor: (await import("../netlify/lib/scores.mts")).Refused });
  assert.equal((await s.list()).blobs.length, 0);
});
