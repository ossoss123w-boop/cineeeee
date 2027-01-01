import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HTML5_PRESETS, PROVEEDORES, getHtml5PresetByIdx, resolveProviderUrl } from '../src/config/providers.ts';
import { isSmartTvUserAgent, shouldInterceptArrowForTv } from '../src/context/TvNavigationContext.tsx';
import {
  generateVipCodeString,
  isMembershipActive,
  isValidVipCodeFormat,
  normalizeVipCode,
} from '../src/services/vipService.ts';
import { sanitizeHttpUrl, sortedPairId, isValidUsername } from '../src/utils/security.ts';
import { mergeBilingualSearchResults, sanitizeSearchQuery } from '../src/utils/search.ts';
import { buildMediaSlugUrl, parseMediaSlugQuery, slugifyMediaTitle } from '../src/utils/slug.ts';
import {
  filterPlayableHlsLevels,
  getActiveSubtitleCues,
  isRtlSubtitleText,
  parseWebVttCuesClient,
} from '../src/utils/subtitles.ts';
import {
  assertSafePublicHttpUrl,
  computeAutoSyncOffsetSeconds,
  convertSrtTextToVtt,
  decryptVidnestEnvelope,
  decryptVidrockToken,
  extractFirstSubtitleFromZip,
  extractMediaLinksFromText,
  handleApiRequest,
  inspectAndFilterHevcManifest,
  inspectAndNormalizeAudioManifest,
  isAllowedOriginalAudioLabel,
  isContaminatedIndianStreamUrl,
  isIndianOrForeignDubLabel,
  normalizeStreamDedupKey,
  parseMaxM3u8Height,
  rankExtractedStreams,
  rewriteM3u8Manifest,
  shiftVttTimestamps,
  stripSubtitleSpamFromVtt,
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

test('dubbed providers contain strictly verified Spanish sources (Embed69 + Vimeus + Xupalace) and 4 VO/SUB providers', () => {
  const dub = PROVEEDORES.filter((p) => p.category === 'dub');
  const sub = PROVEEDORES.filter((p) => p.category === 'sub');
  assert.equal(dub.length, 3);
  assert.equal(sub.length, 4);

  assert.deepEqual(
    dub.map((p) => p.id),
    ['embed69-es', 'vimeus-es', 'xupalace-es']
  );

  const movieUrls = PROVEEDORES.map((p) => resolveProviderUrl(p, 'movie', 550, 1, 1, 'tt0137523'));
  assert.deepEqual(movieUrls, [
    'https://embed69.org/f/tt0137523',
    'https://vimeus.net/e/movie?tmdb=550',
    'https://xupalace.org/f/tt0137523',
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
  assert.equal(
    resolveProviderUrl(dub[2], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://xupalace.org/f/tt0903747-2x05'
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

test('VidRock & VidNest AES-GCM decryptors, resolution parser, dedup key, and speed ranking work accurately', async () => {
  // 1. VidRock AES-256-GCM round-trip
  const vrHex = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';
  const vrKeyBytes = new Uint8Array(vrHex.length / 2);
  for (let i = 0; i < vrKeyBytes.length; i += 1) {
    vrKeyBytes[i] = parseInt(vrHex.slice(i * 2, i * 2 + 2), 16);
  }
  const vrKey = await crypto.subtle.importKey('raw', vrKeyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const vrIv = crypto.getRandomValues(new Uint8Array(12));
  const vrCipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: vrIv },
      vrKey,
      new TextEncoder().encode('https://cdn.example.com/1080/master.m3u8')
    )
  );
  const vrCombined = new Uint8Array(vrIv.length + vrCipher.length);
  vrCombined.set(vrIv, 0);
  vrCombined.set(vrCipher, vrIv.length);
  const vrToken = Buffer.from(vrCombined)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  assert.equal(await decryptVidrockToken(vrToken), 'https://cdn.example.com/1080/master.m3u8');

  // 2. VidNest v2 envelope AES-256-GCM round-trip
  const nonce = 'test-nonce-123';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${nonce}|K3p8vQ2mX9rL5wZ0fN7bG1sH4tJ6dC9_y8S3wM1nQ5pL2`)
  );
  const vnKey = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt']);
  const vnIv = crypto.getRandomValues(new Uint8Array(12));
  const vnCipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: vnIv },
      vnKey,
      new TextEncoder().encode(JSON.stringify({ status: 'success', url: 'https://cdn.example.com/4k/master.m3u8' }))
    )
  );
  const vnCombined = new Uint8Array(vnIv.length + vnCipher.length);
  vnCombined.set(vnIv, 0);
  vnCombined.set(vnCipher, vnIv.length);
  const vnB64Url = Buffer.from(vnCombined)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  assert.deepEqual(await decryptVidnestEnvelope({ v: 2, n: nonce, d: vnB64Url }), {
    status: 'success',
    url: 'https://cdn.example.com/4k/master.m3u8',
  });

  // 3. Resolution parser ignores random hashes while matching #EXT-X-STREAM-INF heights
  const fakeHashManifest = '#EXTM3U\n#EXTINF:5.0,\nhttps://cdn.example.com/seg_4k_abc123.ts';
  assert.equal(parseMaxM3u8Height(fakeHashManifest, 'https://cdn.example.com/hls/item'), 0);
  const realMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480\n480.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160\n2160.m3u8';
  assert.equal(parseMaxM3u8Height(realMaster), 2160);

  // 4. Dedup key strips volatile Expires/Signature params
  assert.equal(
    normalizeStreamDedupKey('https://img1.hscow.com/hls/720/index.m3u8?Expires=111&Signature=abc'),
    normalizeStreamDedupKey('https://img1.hscow.com/hls/720/index.m3u8?Expires=222&Signature=xyz')
  );

  // 5. Ranking prioritizes higher quality, direct CORS access, and lower latency
  const ranked = rankExtractedStreams([
    { id: 'slow-480', heightHint: 480, latencyMs: 900, directAccess: false },
    { id: 'fast-direct-720', heightHint: 720, latencyMs: 60, directAccess: true },
    { id: 'fast-4k', heightHint: 2160, latencyMs: 80, directAccess: false },
  ]);
  assert.equal(ranked[0].id, 'fast-4k');
  assert.equal(ranked[1].id, 'fast-direct-720');
  assert.equal(ranked[2].id, 'slow-480');
});

test('PC arrow keys are never hijacked as PS4/TV mode while Smart TV remotes and Virtual Keyboard remain supported', () => {
  const pcChromeUa =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
  const vidaaTvUa =
    'Mozilla/5.0 (Linux; VIDAA; Hisense) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36';

  assert.equal(isSmartTvUserAgent(pcChromeUa), false);
  assert.equal(isSmartTvUserAgent(vidaaTvUa), true);

  // Desktop PC in player: ArrowLeft/ArrowRight must NOT be intercepted so PlayerModal seeks ±5s
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowRight',
      isSmartTv: false,
      isPlayerOpen: true,
      hasVirtualKeyboard: false,
      hasSelectPicker: false,
      isRangeInput: false,
      isTextField: false,
    }),
    false
  );
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowLeft',
      isSmartTv: false,
      isPlayerOpen: true,
      hasVirtualKeyboard: false,
      hasSelectPicker: false,
      isRangeInput: false,
      isTextField: false,
    }),
    false
  );

  // Desktop PC outside player: arrows stay native (page scroll / browser behavior)
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowDown',
      isSmartTv: false,
      isPlayerOpen: false,
      hasVirtualKeyboard: false,
      hasSelectPicker: false,
      isRangeInput: false,
      isTextField: false,
    }),
    false
  );

  // Virtual Keyboard or Select Picker open: arrows navigate keys/options even on PC
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowRight',
      isSmartTv: false,
      isPlayerOpen: true,
      hasVirtualKeyboard: true,
      hasSelectPicker: false,
      isRangeInput: false,
      isTextField: false,
    }),
    true
  );

  // Hisense VIDAA Smart TV browser: arrows navigate UI except Left/Right on range slider
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowRight',
      isSmartTv: true,
      isPlayerOpen: true,
      hasVirtualKeyboard: false,
      hasSelectPicker: false,
      isRangeInput: false,
      isTextField: false,
    }),
    true
  );
  assert.equal(
    shouldInterceptArrowForTv({
      key: 'ArrowRight',
      isSmartTv: true,
      isPlayerOpen: true,
      hasVirtualKeyboard: false,
      hasSelectPicker: false,
      isRangeInput: true,
      isTextField: false,
    }),
    false
  );
});

test('strict original-audio filters block Indian/foreign dubs, normalize HLS multi-audio DEFAULT=YES, and unzip .srt archives', async () => {
  // 1. Language label filtering
  assert.equal(isIndianOrForeignDubLabel('Hindi', 'en'), true);
  assert.equal(isIndianOrForeignDubLabel('Tamil', 'en'), true);
  assert.equal(isIndianOrForeignDubLabel('English', 'en'), false);
  assert.equal(isIndianOrForeignDubLabel('Korean', 'ko'), false);
  assert.equal(isIndianOrForeignDubLabel('Hindi', 'ko'), true);

  assert.equal(isAllowedOriginalAudioLabel('English', 'en'), true);
  assert.equal(isAllowedOriginalAudioLabel('Hindi', 'en'), false);
  assert.equal(isAllowedOriginalAudioLabel('Korean', 'ko'), true);
  assert.equal(isAllowedOriginalAudioLabel('OST', 'ko'), true);
  assert.equal(isAllowedOriginalAudioLabel('Tamil', 'ko'), false);

  assert.equal(
    isContaminatedIndianStreamUrl('https://img1.fcxmb.com/hls_mps/8272005f54/720/index_266.m3u8'),
    true
  );
  assert.equal(
    isContaminatedIndianStreamUrl('https://cdn2.ngcloud.app/movie/abc/master.m3u8'),
    false
  );

  // 2. Reject Hindi-only HLS manifest
  const hindiOnlyMaster = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hi",DEFAULT=YES,AUTOSELECT=YES,URI="hi.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="aud"',
    'video.m3u8',
  ].join('\n');
  assert.equal(inspectAndNormalizeAudioManifest(hindiOnlyMaster, 'en').rejectedForeignOnly, true);

  // 3. Multi-audio HLS manifest promotes original language track to DEFAULT=YES
  const multiAudioMaster = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hi",DEFAULT=YES,AUTOSELECT=YES,URI="hi.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=NO,URI="en.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,AUDIO="aud"',
    '1080p.m3u8',
  ].join('\n');
  const normRes = inspectAndNormalizeAudioManifest(multiAudioMaster, 'en');
  assert.equal(normRes.rejectedForeignOnly, false);
  assert.ok(normRes.rewrittenManifest.includes('NAME="Hindi",LANGUAGE="hi",DEFAULT=NO,AUTOSELECT=NO'));
  assert.ok(normRes.rewrittenManifest.includes('NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES'));

  // 4. Minimal stored PKZIP subtitle extraction
  const fileName = new TextEncoder().encode('movie-ar.srt');
  const srtContent = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:03,000\nمرحبا\n');
  const localHeaderSize = 30 + fileName.length;
  const cdOffset = localHeaderSize + srtContent.length;
  const cdSize = 46 + fileName.length;
  const totalSize = cdOffset + cdSize + 22;
  const zip = new Uint8Array(totalSize);
  const dv = new DataView(zip.buffer);
  // Local file header
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint16(26, fileName.length, true);
  zip.set(fileName, 30);
  zip.set(srtContent, localHeaderSize);
  // Central directory header
  dv.setUint32(cdOffset, 0x02014b50, true);
  dv.setUint32(cdOffset + 20, srtContent.length, true);
  dv.setUint32(cdOffset + 24, srtContent.length, true);
  dv.setUint16(cdOffset + 28, fileName.length, true);
  dv.setUint32(cdOffset + 42, 0, true);
  zip.set(fileName, cdOffset + 46);
  // End of central directory
  const eocdOffset = cdOffset + cdSize;
  dv.setUint32(eocdOffset, 0x06054b50, true);
  dv.setUint16(eocdOffset + 8, 1, true);
  dv.setUint16(eocdOffset + 10, 1, true);
  dv.setUint32(eocdOffset + 12, cdSize, true);
  dv.setUint32(eocdOffset + 16, cdOffset, true);

  const unzipped = await extractFirstSubtitleFromZip(zip);
  assert.ok(unzipped);
  assert.ok(new TextDecoder().decode(unzipped).includes('مرحبا'));
});

test('VIP code format generation, normalization, and expiration checks work accurately', () => {
  const generated = generateVipCodeString();
  assert.equal(isValidVipCodeFormat(generated), true);
  assert.equal(normalizeVipCode('  monta-dhjt-v9nm  '), 'MONTA-DHJT-V9NM');
  assert.equal(normalizeVipCode('montadhjtv9nm'), 'MONTA-DHJT-V9NM');
  assert.equal(isValidVipCodeFormat('INVALID-123'), false);

  assert.equal(
    isMembershipActive({
      uid: 'u1',
      plan: 'mega',
      codeUsed: generated,
      durationDays: 0,
      isPermanent: true,
      expiresAtMs: 0,
    }),
    true
  );
  assert.equal(
    isMembershipActive({
      uid: 'u1',
      plan: 'fan',
      codeUsed: generated,
      durationDays: 30,
      isPermanent: false,
      expiresAtMs: Date.now() + 60_000,
    }),
    true
  );
  assert.equal(
    isMembershipActive({
      uid: 'u1',
      plan: 'fan',
      codeUsed: generated,
      durationDays: 30,
      isPermanent: false,
      expiresAtMs: Date.now() - 10_000,
    }),
    false
  );
});

test('HEVC/10-bit HLS filter removes incompatible H.265 tracks and keeps H.264', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=3840x2160,CODECS="hev1.2.4.L150.B0,mp4a.40.2"',
    '4k_hevc.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,CODECS="avc1.64002a,mp4a.40.2"',
    '1080_h264.m3u8',
  ].join('\n');

  const serverFiltered = inspectAndFilterHevcManifest(master);
  assert.equal(serverFiltered.allHevc, false);
  assert.equal(serverFiltered.filteredManifest.includes('4k_hevc.m3u8'), false);
  assert.ok(serverFiltered.filteredManifest.includes('1080_h264.m3u8'));

  const allHevc = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="hvc1.1.6.L120.90,mp4a.40.2"',
    '1080_hevc.m3u8',
  ].join('\n');
  assert.equal(inspectAndFilterHevcManifest(allHevc).allHevc, true);

  const clientLevels = [
    { height: 2160, codecs: 'hev1.2.4.L150.B0', name: '4K HEVC' },
    { height: 720, codecs: 'avc1.4d401f', name: '720p' },
    { height: 1080, codecs: 'avc1.64002a', name: '1080p' },
  ];
  const filteredClient = filterPlayableHlsLevels(clientLevels);
  assert.equal(filteredClient.rejectedHevcCount, 1);
  assert.equal(filteredClient.playable.length, 2);
  assert.equal(filteredClient.playable[0].height, 1080);
});

test('/api/proxy/media rewrites EXT-X-MAP & EXT-X-KEY, retries 403 without Origin, and forwards 206 Range + spoofed .jpg TS', async () => {
  const manifest = [
    '#EXTM3U',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"',
    'seg_01.jpg',
  ].join('\n');
  const rewritten = rewriteM3u8Manifest(
    manifest,
    new URL('https://cdn.example.com/hls/720p.m3u8'),
    'https://cineeeee.ossoss123w.workers.dev',
    'https://embed.example.com/',
    'https://embed.example.com',
    undefined,
    '/api/proxy/media'
  );
  assert.ok(rewritten.includes('/api/proxy/media?url=https%3A%2F%2Fcdn.example.com%2Fhls%2Finit.mp4'));
  assert.ok(rewritten.includes('/api/proxy/media?url=https%3A%2F%2Fcdn.example.com%2Fkey.bin'));
  assert.ok(rewritten.includes('/api/proxy/media?url=https%3A%2F%2Fcdn.example.com%2Fhls%2Fseg_01.jpg'));

  const originalFetch = globalThis.fetch;
  let seenHeadersCount = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input);
    const hdrs = new Headers(init?.headers);
    if (u.includes('origin-blocked.mp4')) {
      seenHeadersCount += 1;
      if (hdrs.has('Origin')) {
        return new Response('Forbidden', { status: 403 });
      }
      assert.equal(hdrs.get('Range'), 'bytes=0-3');
      return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x20]), {
        status: 206,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': 'bytes 0-3/100',
          'Accept-Ranges': 'bytes',
        },
      });
    }
    if (u.includes('spoofed-seg.jpg')) {
      return new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const rangeReq = new Request(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy/media?url=' +
        encodeURIComponent('https://cdn.example.com/origin-blocked.mp4') +
        '&orig=' +
        encodeURIComponent('https://bad-origin.example'),
      { headers: { Range: 'bytes=0-3' } }
    );
    const rangeRes = await handleApiRequest(rangeReq);
    assert.ok(rangeRes);
    assert.equal(seenHeadersCount, 2);
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-3/100');

    const jpgTsReq = new Request(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy/media?url=' +
        encodeURIComponent('https://cdn.example.com/spoofed-seg.jpg')
    );
    const jpgTsRes = await handleApiRequest(jpgTsReq);
    assert.ok(jpgTsRes);
    assert.equal(jpgTsRes.status, 200);
    assert.equal(jpgTsRes.headers.get('content-type'), 'video/mp2t');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenSubtitles spam removal, auto-sync offset detection, and client RTL cue parser work accurately', () => {
  const dirtyVtt = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:04.000',
    'Support us and become VIP member to remove all ads from OpenSubtitles.org',
    '',
    '00:00:05.000 --> 00:00:08.500',
    'أهلاً بكم في عالم السينما',
    '',
    '00:00:10.000 --> 00:00:12.000',
    'Hola mundo',
  ].join('\n');

  const cleaned = stripSubtitleSpamFromVtt(dirtyVtt);
  assert.equal(cleaned.includes('OpenSubtitles.org'), false);
  assert.ok(cleaned.includes('أهلاً بكم في عالم السينما'));
  assert.ok(cleaned.includes('Hola mundo'));

  const shifted = shiftVttTimestamps(cleaned, 2.5);
  assert.ok(shifted.includes('00:00:07.500 --> 00:00:11.000'));

  const refVtt = [
    'WEBVTT',
    '',
    '00:00:05.000 --> 00:00:07.000',
    'Line 1',
    '',
    '00:00:10.000 --> 00:00:12.000',
    'Line 2',
    '',
    '00:00:15.000 --> 00:00:17.000',
    'Line 3',
    '',
    '00:00:20.000 --> 00:00:22.000',
    'Line 4',
    '',
    '00:00:25.000 --> 00:00:27.000',
    'Line 5',
    '',
    '00:00:30.000 --> 00:00:32.000',
    'Line 6',
    '',
    '00:00:35.000 --> 00:00:37.000',
    'Line 7',
  ].join('\n');
  const delayedVtt = shiftVttTimestamps(refVtt, 3.0);
  const autoOffset = computeAutoSyncOffsetSeconds(delayedVtt, refVtt);
  assert.ok(Math.abs(autoOffset - -3.0) < 0.2);

  const parsedCues = parseWebVttCuesClient(cleaned);
  assert.equal(parsedCues.length, 2);
  assert.equal(isRtlSubtitleText(parsedCues[0].text), true);
  assert.equal(isRtlSubtitleText(parsedCues[1].text), false);

  const activeAt6 = getActiveSubtitleCues(parsedCues, 6.0, 0);
  assert.equal(activeAt6.length, 1);
  assert.equal(activeAt6[0].text, 'أهلاً بكم في عالم السينما');

  // With +1.5s manual delay, cue starting at 5.0s should appear at videoTime=6.5s
  assert.equal(getActiveSubtitleCues(parsedCues, 6.0, 1.5).length, 0);
  assert.equal(getActiveSubtitleCues(parsedCues, 7.0, 1.5).length, 1);
});

test('Vimeus Spanish dual-audio promotion, CinemaScope 1080p tiering, and X-XVS-Playback proxy work cleanly', async () => {
  const dualMaster = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Español",LANGUAGE="es",AUTOSELECT=NO,DEFAULT=NO,URI="a_es.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="English",LANGUAGE="en",AUTOSELECT=YES,DEFAULT=YES,URI="a_en.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2514752,RESOLUTION=1920x800,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio0"',
    'v_1080.m3u8',
  ].join('\n');

  assert.equal(parseMaxM3u8Height(dualMaster), 1080);

  const esNorm = inspectAndNormalizeAudioManifest(dualMaster, 'es');
  assert.equal(esNorm.rejectedForeignOnly, false);
  assert.ok(esNorm.rewrittenManifest.includes('NAME="Español",LANGUAGE="es",AUTOSELECT=YES,DEFAULT=YES'));
  assert.ok(esNorm.rewrittenManifest.includes('NAME="English",LANGUAGE="en",AUTOSELECT=NO,DEFAULT=NO'));

  const fakeXvs = 'a'.repeat(64);
  const rewrittenWithXvs = rewriteM3u8Manifest(
    dualMaster,
    new URL('https://s9.vimeos.net/hls2/pg/master.m3u8'),
    'https://cineeeee.ossoss123w.workers.dev',
    'https://vimeos.net/embed-ymt48z3cajt0.html',
    'https://vimeos.net',
    'es',
    '/api/proxy/media',
    fakeXvs
  );
  assert.ok(rewrittenWithXvs.includes(`&ol=es&xvs=${fakeXvs}`));

  const originalFetch = globalThis.fetch;
  let capturedXvsHeader = '';
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const hdrs = new Headers(init?.headers);
    capturedXvsHeader = hdrs.get('X-XVS-Playback') || '';
    return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1920x800\nv.m3u8', {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.apple.mpegurl' },
    });
  }) as typeof fetch;

  try {
    const req = new Request(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy/media?url=' +
        encodeURIComponent('https://s9.vimeos.net/hls2/pg/master.m3u8') +
        '&ref=' +
        encodeURIComponent('https://vimeos.net/embed-ymt48z3cajt0.html') +
        '&ol=es&xvs=' +
        fakeXvs
    );
    const res = await handleApiRequest(req);
    assert.ok(res);
    assert.equal(res.status, 200);
    assert.equal(capturedXvsHeader, fakeXvs);
    const body = await res.text();
    assert.ok(body.includes(`&xvs=${fakeXvs}`));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('unique ?slug=... and ?slug=...&ep=N URLs build and parse deterministically', () => {
  assert.equal(slugifyMediaTitle('Spider-Man: Brand New Day!'), 'spider-man-brand-new-day');
  assert.equal(slugifyMediaTitle('Berserk: Ōgon Jidai-Hen III - Kōrin'), 'berserk-ogon-jidai-hen-iii-korin');

  const movieUrl = buildMediaSlugUrl('movie', 969681, 'Spider-Man: Brand New Day');
  assert.equal(movieUrl, '/?slug=spider-man-brand-new-day-969681');
  const parsedMovie = parseMediaSlugQuery(movieUrl.replace('/?', '?'));
  assert.deepEqual(parsedMovie, {
    slug: 'spider-man-brand-new-day-969681',
    queryTitle: 'spider man brand new day',
    tmdbId: 969681,
    mediaTypeHint: 'movie',
    season: 1,
    episode: 1,
  });

  const tvEp1Url = buildMediaSlugUrl('tv', 1396, 'Breaking Bad', 1, 1);
  assert.equal(tvEp1Url, '/?slug=breaking-bad-1396&ep=1');
  const parsedTv1 = parseMediaSlugQuery('?slug=breaking-bad-1396&ep=1');
  assert.deepEqual(parsedTv1, {
    slug: 'breaking-bad-1396',
    queryTitle: 'breaking bad',
    tmdbId: 1396,
    mediaTypeHint: 'tv',
    season: 1,
    episode: 1,
  });

  const tvS2Url = buildMediaSlugUrl('tv', 1396, 'Breaking Bad', 2, 7);
  assert.equal(tvS2Url, '/?slug=breaking-bad-1396&s=2&ep=7');
  const parsedTv2 = parseMediaSlugQuery('?slug=breaking-bad-1396&s=2&ep=7');
  assert.equal(parsedTv2?.season, 2);
  assert.equal(parsedTv2?.episode, 7);
  assert.equal(parsedTv2?.mediaTypeHint, 'tv');

  const bareSlug = parseMediaSlugQuery('?slug=berserk-ougon-jidai-hen-iii-kourin&ep=1');
  assert.equal(bareSlug?.tmdbId, null);
  assert.equal(bareSlug?.queryTitle, 'berserk ougon jidai hen iii kourin');
  assert.equal(bareSlug?.mediaTypeHint, 'tv');
  assert.equal(bareSlug?.episode, 1);
});

test('search query sanitizer cleans punctuation and bilingual merger ranks artwork and popularity first', () => {
  assert.equal(sanitizeSearchQuery('  big ,mike  '), 'big mike');
  assert.equal(sanitizeSearchQuery('spider-man... no_way!'), 'spider-man no way');
  assert.equal(sanitizeSearchQuery(',,,...'), '');

  const primaryEs = [
    {
      id: 1,
      media_type: 'movie' as const,
      title: 'Big Mike (Sin foto)',
      poster_path: null,
      backdrop_path: null,
      popularity: 12,
      vote_count: 1,
      vote_average: 0,
    },
    {
      id: 2,
      media_type: 'movie' as const,
      title: 'El Gran Mike',
      poster_path: null,
      backdrop_path: null,
      popularity: 45,
      vote_count: 200,
      vote_average: 7.4,
    },
    {
      id: 3,
      media_type: 'person' as unknown as 'movie',
      title: 'Ignored Person',
      popularity: 999,
    },
  ];
  const secondaryEn = [
    {
      id: 2,
      media_type: 'movie' as const,
      title: 'The Big Mike',
      poster_path: '/en-poster-2.jpg',
      backdrop_path: '/en-backdrop-2.jpg',
      popularity: 52,
      vote_count: 220,
      vote_average: 7.4,
    },
    {
      id: 4,
      media_type: 'tv' as const,
      name: 'Mike Series',
      poster_path: '/en-poster-4.jpg',
      popularity: 18,
      vote_count: 30,
      vote_average: 6.8,
    },
  ];

  const merged = mergeBilingualSearchResults(primaryEs, secondaryEn);
  assert.equal(merged.length, 3);
  // Item 2 keeps Spanish title from primary while inheriting missing English poster & topping popularity
  assert.equal(merged[0].id, 2);
  assert.equal(merged[0].title, 'El Gran Mike');
  assert.equal(merged[0].poster_path, '/en-poster-2.jpg');
  // Item 4 with artwork beats Item 1 without artwork even though both are ordered after Item 2
  assert.equal(merged[1].id, 4);
  assert.equal(merged[2].id, 1);
});






