import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { deskServer } from '../server/server.ts';

const SIZE = { width: 1080, height: 740 };
const FRAME_MS = 100;
const REFUND = 'Refund A-1001, it arrived broken';

const frames = await mkdtemp(join(tmpdir(), 'order-desk-'));
const server = deskServer().listen(0, 'localhost');
await once(server, 'listening');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: SIZE, colorScheme: 'light', baseURL: `http://localhost:${server.address().port}` });

const shots = [];
let recording = true;

async function record() {
  while (recording) {
    const time = Date.now();
    const file = join(frames, `${shots.length}.png`);
    await page.screenshot({ path: file, caret: 'initial' });
    shots.push({ file, time });
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, FRAME_MS - (Date.now() - time))));
  }
}

async function showPointer() {
  await page.evaluate(() => {
    const pointer = document.createElement('div');
    pointer.style.cssText = 'position:fixed;z-index:9999;width:26px;height:26px;margin:-13px;border-radius:50%;'
      + 'border:3px solid #d9480f;background:#d9480f33;pointer-events:none;transition:left .5s,top .5s;left:50%;top:60%';
    document.body.append(pointer);
    addEventListener('mousemove', ({ clientX, clientY }) => {
      Object.assign(pointer.style, { left: `${clientX}px`, top: `${clientY}px` });
    });
  });
}

async function click(target) {
  await target.hover();
  await page.waitForTimeout(900);
  await target.click();
}

const question = page.getByRole('textbox', { name: 'Ask about an order' });
const button = (name) => page.getByRole('button', { name, exact: true });

async function ask(text) {
  await click(question);
  await question.pressSequentially(text, { delay: 45 });
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
}

await page.goto('/?demo=scripted');
await question.waitFor();
await showPointer();
const filming = record();
await page.waitForTimeout(1200);

await ask('Which orders are there?');
await page.getByText('A-1004.').waitFor();
await page.waitForTimeout(2200);

await ask(REFUND);
await button('Decline').waitFor();
await page.waitForTimeout(1500);
await click(button('Decline'));
await page.getByText('I did not refund A-1001.').waitFor();
await page.waitForTimeout(1800);

await click(page.getByRole('switch'));
await page.waitForTimeout(1000);
await ask(REFUND);
await button('Approve').waitFor();
await page.waitForTimeout(1500);
await click(button('Approve'));
await page.getByText('changed nothing.').waitFor();
await page.locator('#refunds-title').hover();
await page.waitForTimeout(7000);

recording = false;
await filming;
await browser.close();
server.close();
server.closeAllConnections();

const list = shots.map(({ file, time }, index) => {
  const next = shots[index + 1]?.time ?? time + FRAME_MS;
  return `file '${file}'\nduration ${(next - time) / 1000}`;
});
await writeFile(join(frames, 'list.txt'), list.join('\n'));

const output = (name) => fileURLToPath(new URL(`../docs/${name}`, import.meta.url));
const encode = (...options) => execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'), ...options,
], { stdio: 'inherit' });
encode('-vf', 'fps=15', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output('order-desk.mp4'));
encode('-filter_complex', 'fps=8,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
  output('order-desk.gif'));
await rm(frames, { recursive: true });
console.log(`Recorded ${((shots.at(-1).time - shots[0].time) / 1000).toFixed(1)} seconds in ${shots.length} frames`);
