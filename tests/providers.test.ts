import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HTML5_PRESETS, PROVEEDORES, getHtml5PresetByIdx, resolveProviderUrl } from '../src/config/providers.ts';
import { sanitizeHttpUrl, sortedPairId, isValidUsername } from '../src/utils/security.ts';
import {
  assertSafePublicHttpUrl,
  convertSrtTextToVtt,
  extractMediaLinksFromText,
  rewriteM3u8Manifest,
  unpackDeanEdwards,
} from '../worker/extractor.ts';

test('index.html has CSP, no-referrer, and contains zero plaintext video provider domains or TMDB keys', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('name="referrer" content="no-referrer"'));
  assert.equal(html.includes('embed69.org'), false);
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

test('all 14 runtime-decoded providers split 10 dubbed / 4 subbed and generate expected URLs', () => {
  const dub = PROVEEDORES.filter((p) => p.category === 'dub');
  const sub = PROVEEDORES.filter((p) => p.category === 'sub');
  assert.equal(dub.length, 10);
  assert.equal(sub.length, 4);

  const movieUrls = PROVEEDORES.map((p) => resolveProviderUrl(p, 'movie', 550, 1, 1, 'tt0137523'));
  assert.deepEqual(movieUrls, [
    'https://embed69.org/f/tt0137523',
    'https://vidnest.fun/movie/550?lang=es',
    'https://vidlink.pro/movie/550?primaryColor=e11d48&autoplay=true',
    'https://autoembed.me/movie/tmdb/550',
    'https://play.xpass.top/e/movie/550',
    'https://vidfast.vc/movie/550?autoPlay=true',
    'https://apiplayer.ru/embed/movie/550',
    'https://anyembed.xyz/embed/tmdb-movie-550',
    'https://vidrock.net/movie/550',
    'https://vidsrc.su/embed/movie/550',
    'https://vidsrc.sh/embed/movie?tmdb=550&ds_lang=es',
    'https://vidprime.top/movie/550',
    'https://www.viduki.net/1/movie/550',
    'https://www.2embed.cc/embed/550?lang=es',
  ]);

  assert.equal(
    resolveProviderUrl(PROVEEDORES[0], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://embed69.org/f/tt0903747-2x05'
  );
  assert.equal(
    resolveProviderUrl(dub[3], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://autoembed.me/tv/tmdb/1396-2-5'
  );
  assert.equal(
    resolveProviderUrl(dub[7], 'tv', 1396, 2, 5, 'tt0903747'),
    'https://anyembed.xyz/embed/tmdb-tv-1396-2-5'
  );
});

test('HTML5 Watch2Together presets expose Sub ES, Sub AR, and 3 Spanish-dubbed mirrors', () => {
  assert.equal(HTML5_PRESETS.length, 5);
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
});

test('worker extractor blocks loopback/private SSRF targets and rewrites HLS + SRT cleanly', () => {
  assert.equal(assertSafePublicHttpUrl('http://127.0.0.1:3000/secret'), null);
  assert.equal(assertSafePublicHttpUrl('http://169.254.169.254/latest/meta-data'), null);
  assert.equal(assertSafePublicHttpUrl('http://192.168.1.10/video.mp4'), null);
  assert.equal(assertSafePublicHttpUrl('file:///etc/passwd'), null);
  assert.ok(assertSafePublicHttpUrl('https://cdn.example.com/master.m3u8'));

  const vtt = convertSrtTextToVtt('1\r\n00:00:01,500 --> 00:00:04,000\r\nHola mundo');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:01.500 --> 00:00:04.000'));

  const rewritten = rewriteM3u8Manifest(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="/key.bin"\n720p/seg0.ts',
    new URL('https://cdn.example.com/hls/master.m3u8'),
    'https://cineeeee.ossoss123w.workers.dev',
    'https://embed.example.com/'
  );
  assert.ok(
    rewritten.includes(
      'https://cineeeee.ossoss123w.workers.dev/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fhls%2F720p%2Fseg0.ts'
    )
  );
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
