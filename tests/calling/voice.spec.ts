import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
for (const autoStart of [false, true])
  test(
    (autoStart
      ? 'automatic notice without agent prompt'
      : 'no policy authorization, no capture') +
      ' · mixed recording and private upload',
    async ({ page }) => {
      const app = resolve('apps/business-app');
      const bundle = await build({
        stdin: {
          resolveDir: app,
          loader: 'tsx',
          contents: `
import {createRoot} from 'react-dom/client';
import {VoiceTools} from './src/app/dashboard/whatsapp/voice-tools';
const ctx=new AudioContext();
function tone(freq){
 const src=ctx.createOscillator(),out=ctx.createMediaStreamDestination();
 src.frequency.value=freq;src.connect(out);src.start();return out.stream;
}
const mic=tone(330),remote=tone(660);
const peer=new RTCPeerConnection();
const sender=peer.addTrack(mic.getAudioTracks()[0],mic);
window.originalAudio=()=>sender.track===mic.getAudioTracks()[0];
createRoot(document.body).render(<VoiceTools line="demo" media={()=>({mic,remote,peer,call:'testID'})} notify={text=>document.title=text}/>);
`,
        },
        bundle: true,
        jsx: 'automatic',
        tsconfig: resolve(app, 'tsconfig.json'),
        write: false,
        define: { 'process.env.NODE_ENV': '"production"' },
      });
      let posts = 0;
      let prompts = 0,
        notices = 0;
      page.on('dialog', async (d) => {
        prompts++;
        await d.dismiss();
      });
      await page.route('**/*', async (route) => {
        const req = route.request();
        if (req.isNavigationRequest())
          return route.fulfill({
            contentType: 'text/html',
            body: '<body></body>',
          });
        if (req.url().endsWith('/call-audio/quality-v1.txt')) {
          notices++;
          return route.fulfill({
            path: resolve(app, 'public/call-audio/quality-v1.txt'),
          });
        }
        if (req.method() === 'POST') {
          posts++;
          const b = req.postDataBuffer();
          expect(b?.length).toBeGreaterThan(600);
          expect(b?.subarray(0, 4).toString('hex')).toBe('1a45dfa3');
          expect(req.headers()['x-voice-call']).toBe('testID');
          expect(req.headers()['x-recording-notice']).toBe('quality-v1');
          expect(req.headers()['x-recording-consent']).toBeUndefined();
          return route.fulfill({ status: 201, json: { saved: true } });
        }
        return route.fulfill({
          json: { record: true, assist: false, cloud: false, autoStart },
        });
      });
      await page.goto('https://calls.test/');
      await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
      if (!autoStart) {
        await page.waitForTimeout(1000);
        await expect(page.getByRole('button')).toHaveCount(0);
        expect([prompts, notices, posts]).toEqual([0, 0, 0]);
        return;
      }
      await expect(page.getByText(/Playing notice/)).toBeVisible();
      await expect
        .poll(() => page.evaluate('window.originalAudio()'))
        .toBe(false);
      expect(posts).toBe(0);
      await expect(
        page.getByText('Stop recording', { exact: false }),
      ).toBeVisible();
      expect(await page.evaluate('window.originalAudio()')).toBe(true);
      expect([prompts, notices]).toEqual([0, 1]);
      await page.waitForTimeout(1500);
      await page.getByText('Stop recording', { exact: false }).click();
      await expect(page).toHaveTitle('Recording saved.');
      expect(posts).toBe(1);
    },
  );
test('private suggestions, conversational audio and handoff over a simulated AI server and a local WebRTC sender', async ({
  page,
}) => {
  const app = resolve('apps/business-app');
  const bundle = await build({
    stdin: {
      resolveDir: app,
      loader: 'tsx',
      contents: `
 import {createRoot} from 'react-dom/client';
 import {VoiceTools} from './src/app/dashboard/whatsapp/voice-tools';
 const ctx=new AudioContext();
 function tone(freq){
  const src=ctx.createOscillator(),out=ctx.createMediaStreamDestination();
  src.frequency.value=freq;src.connect(out);src.start();return out.stream;
 }
 const mic=tone(330),remote=tone(660);
 const peer=new RTCPeerConnection();
 const human=mic.getAudioTracks()[0];
 const sender=peer.addTrack(human,mic);

 window.RTCPeerConnection=class FakeService {
  addTrack(t){if(t!==remote.getAudioTracks()[0])throw new Error('wrong input')}
  close(){}
  createOffer(){return {sdp:'v=0'};}
  setLocalDescription(s){this.localDescription=s}
  createDataChannel(){
   const sendEvent=o=>this.channel.onmessage({data:JSON.stringify(o)});
   this.channel={send:()=>sendEvent({type:'response.output_audio_transcript.done',transcript:'AI greeting'})};
   window.handoff=()=>sendEvent({type:'response.function_call_arguments.done',name:'handoff'});
   return this.channel
  }
  setRemoteDescription(answer){
    if(answer.sdp==='agent')this.ontrack({track:tone(440).getAudioTracks()[0]});
    this.channel.onopen();
    if(answer.sdp==='assist')this.channel.onmessage({data:JSON.stringify({type:'response.output_text.done',text:'Ask about the plot.'})});
  }
 };
 window.fetch=async (url,init)=>{
  if(!init.body)return Response.json({record:false,assist:true,cloud:false});
  const data=JSON.parse(init.body);
  if(!data.consent)throw Error('Missing consent');
  return new Response(data.mode);
 };
 window.usingMic=()=>sender.track===human&&human.enabled;
 createRoot(document.body).render(<VoiceTools line="demo" media={()=>({mic,remote,peer,call:'testID'})} notify={text=>document.title=text}/>);
 `,
    },
    bundle: true,
    jsx: 'automatic',
    tsconfig: resolve(app, 'tsconfig.json'),
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  );
  await page.goto('https://calls.test/');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  page.on('dialog', (d) => d.accept());
  await page.getByText('AI suggestions').click();
  await expect(page.getByText('Ask about the plot.')).toBeVisible();
  expect(await page.evaluate('window.usingMic()')).toBe(true);
  await page.getByText('Stop assist').click();
  await page.getByText('Let AI speak').click();
  await expect(page.getByText('AI greeting')).toBeVisible();
  expect(await page.evaluate('window.usingMic()')).toBe(false);
  await page.evaluate('window.handoff()');
  await expect(page.getByText('Let AI speak')).toBeVisible();
  expect(await page.evaluate('window.usingMic()')).toBe(true);
});

test('toggle once, start a second call, cancel before recording, no restart, disable for third call', async ({
  page,
}) => {
  const app = resolve('apps/business-app');
  const bundle = await build({
    stdin: {
      resolveDir: app,
      loader: 'tsx',
      contents: `
import {createRoot} from 'react-dom/client';
import {VoiceTools,VoicePreferences} from './src/app/dashboard/whatsapp/voice-tools';
const ctx=new AudioContext();
function tone(freq){
 const src=ctx.createOscillator(),out=ctx.createMediaStreamDestination();
 src.frequency.value=freq;src.connect(out);src.start();return out.stream;
}
const mic=tone(330),remote=tone(660);
const peer=new RTCPeerConnection(), sender=peer.addTrack(mic.getAudioTracks()[0],mic);
const root=createRoot(document.body);
window.restored=()=>sender.track===mic.getAudioTracks()[0];
window.demo=(id)=>root.render(<><VoicePreferences line="sales"/>{id&&<VoiceTools key={id} line="sales" media={()=>({mic,remote,peer,call:id})} notify={text=>document.title=text}/>}</>);
window.demo(null);
`,
    },
    bundle: true,
    jsx: 'automatic',
    tsconfig: resolve(app, 'tsconfig.json'),
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  let on = false,
    posts = 0,
    dialog = 0,
    notices = 0;
  page.on('dialog', async (d) => {
    dialog++;
    await d.dismiss();
  });
  await page.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (req.isNavigationRequest())
      return r.fulfill({ body: '<body></body>', contentType: 'text/html' });
    if (url.pathname.endsWith('quality-v1.txt')) {
      notices++;
      return r.fulfill({
        path: resolve(app, 'public/call-audio/quality-v1.txt'),
      });
    }
    expect(url.searchParams.get('line')).toBe('sales');
    if (req.method() === 'PATCH') on = req.postDataJSON().enabled;
    if (req.method() === 'POST') {
      posts++;
      return r.fulfill({ status: 201, body: 'saved' });
    }
    return r.fulfill({
      json: {
        record: on,
        autoStart: on && url.searchParams.get('notice') === 'quality-v1',
        assist: false,
        cloud: false,
      },
    });
  });
  await page.goto('https://calls.test/');
  await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
  await expect(
    page.getByText('Automatic recording off', { exact: true }),
  ).toBeVisible();
  const toggle = page.getByRole('switch');
  await toggle.click();
  await expect(toggle).toBeChecked();
  for (const id of ['one', 'two']) {
    await page.evaluate('window.demo("' + id + '")');
    const btn = page.getByText(/Playing notice/);
    await expect(btn).toBeVisible();
    await expect.poll(() => page.evaluate('window.restored()')).toBe(false);
    if (id === 'one') {
      await page.getByText(/Stop recording/).click();
      await expect.poll(() => posts).toBe(1);
    } else await btn.click();
    await expect.poll(() => page.evaluate('window.restored()')).toBe(true);
    await expect(btn).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Start recording' }),
    ).toBeVisible();
  }
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(
    page.getByText('Automatic recording off', { exact: true }),
  ).toBeVisible();
  await page.evaluate('window.demo("three")');
  await page.waitForTimeout(1300);
  expect({ on, posts, dialog, notices }).toEqual({
    on: false,
    posts: 1,
    dialog: 0,
    notices: 2,
  });
});
