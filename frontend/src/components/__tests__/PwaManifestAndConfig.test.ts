import { describe, it, expect } from 'vitest';
import manifest from '../../../public/manifest.json';
import swCode from '../../../public/sw.js?raw';
import indexHtml from '../../../index.html?raw';

describe('PWA Installability & Standalone App Configuration', () => {
  it('manifest.json defines standalone display, root scope, and required PNG any + maskable icons', () => {
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');

    const pngIcons = (manifest.icons || []).filter((ic) => ic.type === 'image/png');
    expect(pngIcons.some((ic) => ic.sizes === '192x192' && ic.purpose === 'any')).toBe(true);
    expect(pngIcons.some((ic) => ic.sizes === '512x512' && ic.purpose === 'any')).toBe(true);
    expect(pngIcons.some((ic) => ic.sizes === '192x192' && ic.purpose === 'maskable')).toBe(true);
    expect(pngIcons.some((ic) => ic.sizes === '512x512' && ic.purpose === 'maskable')).toBe(true);
  });

  it('service worker sw.js exists with install, activate, and fetch handlers', () => {
    expect(swCode).toContain("addEventListener('install'");
    expect(swCode).toContain("addEventListener('activate'");
    expect(swCode).toContain("addEventListener('fetch'");
  });

  it('index.html includes standalone mobile/iOS PWA meta tags, apple-touch-icon, and verification tag', () => {
    expect(indexHtml).toContain('rel="manifest" href="./manifest.json"');
    expect(indexHtml).toContain('name="mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('rel="apple-touch-icon"');
    expect(indexHtml).toContain('name="google-site-verification"');
  });
});
