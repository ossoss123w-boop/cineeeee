import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HTML5_PRESETS, PROVEEDORES, getHtml5PresetByIdx, resolveProviderUrl } from '../src/config/providers.ts';
import { sanitizeHttpUrl, sortedPairId, isValidUsername } from '../src/utils/security.ts';
import {
  assertSafePublicHttpUrl,
  convertSrtTextToVtt,
  extractMediaLinksFromText,
  handleApiRequest,
  rewriteM3u8Manifest,
  unpackDeanEdwards,
  unwrapVidprimeProxyUrl,
} from '../worker/extractor.ts';

test('index.html has CSP, no-referrer, and contains zero plaintext video provider domains or TMDB keys', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('name="referrer" content="no-referrer"'));
  assert.equal(html.includes('embed69.org'), false);
  assert.equal(html.includes('vimeus.net'), false);
  assert.equal(html.includes('vidlink.pro'), false);
  assert.equal(html.includes('vidnest.fun'), false);
  assert.equal(html.includes('vidrock.net'), false);
  assert.equal(html.includes('vidsrc.sh'), false);
  assert.equal(html.includes('autoembed.me'), false);
  assert.equal(html.includes('play.xpass.top'), false);
  assert.equal(html.includes('vidfast.vc'), false);
  assert.equal(html.includes('apiplayer.ru'), false);
  assert.equal(html.includes('anyembed.xyz'), false);
  assert.equal(html.includes('vidsrc.su'), false);
  assert.equal(html.includes('7dc55c684f2f3e488da4df1b07069c98'), false);
});

test('sanitizeHttpUrl strictly allows http/https and blocks javascript: and data:', () => {
  assert.equal(sanitizeHttpUrl('https://example.com/avatar.png'), 'https://example.com/avatar.png');
  assert.equal(sanitizeHttpUrl('http://cdn.example.org/video.mp4'), 'http://cdn.example.org/video.mp4');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeHttpUrl('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeHttpUrl('   '), '');
});

test('dubbed providers contain strictly verified Spanish sources (Embed69 + Vimeus) and 4 VO/SUB providers', () => {
  const dub = PROVEEDORES.filter((p) => p.category === 'dub');
  const sub = PROVEEDORES.filter((p) => p.category === 'sub');
  assert.equal(dub.length, 2);
  assert.equal(sub.length, 4);

  assert.deepEqual(
    dub.map((p) => p.id),
    ['embed69-es', 'vimeus-es']
  );

  const movieUrls = PROVEEDORES.map((p) => resolveProviderUrl(p, 'movie', 550, 1, 1, 'tt0137523'));
  assert.deepEqual(movieUrls, [
    'https://embed69.org/f/tt0137523',
    'https://vimeus.net/e/movie?tmdb=550',
    'https://vidsrc.sh/embed/movie?tmdb=550&ds_lang=es',
    'https://vidprime.top/movie/550',
    'https://www.viduki.net/1/movie/550',
    'https://www.2embed.cc/embed/550?lang=es',
  ]);

  assert.equal(
    resolveProviderUrl(dub[0], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://embed69.org/f/tt0903747-2x05'
  );
  assert.equal(
    resolveProviderUrl(dub[1], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://vimeus.net/e/serie?tmdb=1396&se=2&ep=5'
  );
});

test('HTML5 Watch2Together presets expose Sub ES, Sub AR, 3x Dub ES, and Árabe Pro (ad-free)', () => {
  assert.equal(HTML5_PRESETS.length, 6);
  assert.equal(getHtml5PresetByIdx(0).modeKey, 'sub-es');
  assert.equal(getHtml5PresetByIdx(0).trackLang, 'es');
  assert.equal(getHtml5PresetByIdx(0).subtitleEnabled, true);
  assert.equal(getHtml5PresetByIdx(1).modeKey, 'sub-ar');
  assert.equal(getHtml5PresetByIdx(1).trackLang, 'ar');
  assert.equal(getHtml5PresetByIdx(1).subtitleEnabled, true);
  assert.equal(getHtml5PresetByIdx(2).modeKey, 'dub-es');
  assert.equal(getHtml5PresetByIdx(2).subtitleEnabled, false);
  assert.equal(getHtml5PresetByIdx(3).modeKey, 'dub-es-alt');
  assert.equal(getHtml5PresetByIdx(3).subtitleEnabled, false);
  assert.equal(getHtml5PresetByIdx(4).modeKey, 'dub-es-multi');
  assert.equal(getHtml5PresetByIdx(4).subtitleEnabled, false);
  assert.equal(getHtml5PresetByIdx(5).modeKey, 'sub-ar-pro');
  assert.equal(getHtml5PresetByIdx(5).trackLang, 'ar');
  assert.equal(getHtml5PresetByIdx(5).subtitleEnabled, true);
});

test('worker extractor blocks loopback/private SSRF targets, unwraps Vidprime proxies, and rewrites HLS + SRT cleanly', () => {
  assert.equal(assertSafePublicHttpUrl('http://127.0.0.1:3000/secret'), null);
  assert.equal(assertSafePublicHttpUrl('http://169.254.169.254/latest/meta-data'), null);
  assert.equal(assertSafePublicHttpUrl('http://192.168.1.10/video.mp4'), null);
  assert.equal(assertSafePublicHttpUrl('file:///etc/passwd'), null);
  assert.ok(assertSafePublicHttpUrl('https://cdn.example.com/master.m3u8'));

  const encodedMeta = Buffer.from('Origin=https://vidstack.space|Referer=https://vidstack.space/', 'utf8').toString('base64');
  const unwrapped = unwrapVidprimeProxyUrl(
    `https://cd.lostareyou.lol/proxy?url=${encodeURIComponent('https://vip.cdn.example/hls/index.m3u8')}&data=${encodeURIComponent(encodedMeta)}`,
    'https://vidprime.top/'
  );
  assert.deepEqual(unwrapped, {
    streamUrl: 'https://vip.cdn.example/hls/index.m3u8',
    referer: 'https://vidstack.space/',
    originHeader: 'https://vidstack.space',
  });

  const ssrfWrapped = unwrapVidprimeProxyUrl(
    'https://cd.lostareyou.lol/proxy?url=http%3A%2F%2F127.0.0.1%3A8080%2Fmaster.m3u8',
    'https://vidprime.top/'
  );
  assert.equal(ssrfWrapped, null);

  const vtt = convertSrtTextToVtt('1\r\n00:00:01,500 --> 00:00:04,000\r\nHola mundo');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:01.500 --> 00:00:04.000'));

  const rewritten = rewriteM3u8Manifest(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"\n720p/seg0.ts',
    new URL('https://cdn.example.com/hls/master.m3u8'),
    'https://cineeeee.ossoss123w.workers.dev',
    'https://embed.example.com/',
    'https://embed.example.com'
  );
  assert.ok(
    rewritten.includes(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fhls%2F720p%2Fseg0.ts'
    )
  );
  assert.ok(rewritten.includes('&orig=https%3A%2F%2Fembed.example.com'));
  assert.ok(
    rewritten.includes(
      'URI="https://cineeeee.ossoss123w.workers.dev/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fkey.bin'
    )
  );

  const extracted = extractMediaLinksFromText(
    '<script>var cfg={"file":"https:\\/\\/edge.cdn.example\\/video\\/master.m3u8?t=1"};</script>',
    new URL('https://player.example.com/e/1')
  );
  assert.deepEqual(extracted.streams, ['https://edge.cdn.example/video/master.m3u8?t=1']);

  const packedSample =
    "eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('0 1=\"2://3.4/5/6.7\";',8,8,'var|src|https|cdn|test|hls|master|m3u8'.split('|'),0,{}))";
  assert.equal(unpackDeanEdwards(packedSample), 'var src="https://cdn.test/hls/master.m3u8";');
});

test('sortedPairId and username validation behave deterministically', () => {
  assert.equal(sortedPairId('uidB', 'uidA'), 'uidA_uidB');
  assert.equal(sortedPairId('uidA', 'uidB'), 'uidA_uidB');
  assert.equal(isValidUsername('@by_monta'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('bad user!'), false);
});

test('/api/proxy forwards disguised MPEG-TS binary segments sent as text/html and blocks real HTML pages', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('ts-disguised')) {
      const mpegTsBytes = new Uint8Array([0x47, 0x40, 0x00, 0x30, 0xa6, 0x00, 0xff, 0xff]);
      return new Response(mpegTsBytes, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return new Response('<!DOCTYPE html><html><body>Blocked</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }) as typeof fetch;

  try {
    const tsReq = new Request(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy?url=' +
        encodeURIComponent('https://cdn.example.com/ts-disguised.html')
    );
    const tsRes = await handleApiRequest(tsReq);
    assert.ok(tsRes);
    assert.equal(tsRes.status, 200);
    assert.equal(tsRes.headers.get('content-type'), 'video/mp2t');
    const outBytes = new Uint8Array(await tsRes.arrayBuffer());
    assert.equal(outBytes[0], 0x47);
    assert.equal(outBytes.length, 8);

    const htmlReq = new Request(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy?url=' +
        encodeURIComponent('https://cdn.example.com/blocked.html')
    );
    const htmlRes = await handleApiRequest(htmlReq);
    assert.ok(htmlRes);
    assert.equal(htmlRes.status, 415);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
