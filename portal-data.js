/* ==========================================================================
   MATOYUN AKADEMİ — VERİ KATMANI, INDEXEDDB VE INLINE ZIP MOTORU
   ========================================================================== */
(function (global) {
  'use strict';

  const DB_NAME = 'matoyun_zip_packages_db';
  const DB_STORE = 'packages';

  const PackageDB = {
    _open() {
      return new Promise((resolve, reject) => {
        if (!global.indexedDB) {
          reject(new Error('IndexedDB desteklenmiyor'));
          return;
        }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            db.createObjectStore(DB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async put(id, arrayBuffer) {
      const db = await this._open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).put(arrayBuffer, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async get(id) {
      const db = await this._open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const req = tx.objectStore(DB_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },
    async clear() {
      const db = await this._open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  };

  const ZipGameEngine = {
    MIME_TYPES: {
      html: 'text/html;charset=utf-8',
      htm: 'text/html;charset=utf-8',
      css: 'text/css;charset=utf-8',
      js: 'application/javascript;charset=utf-8',
      mjs: 'application/javascript;charset=utf-8',
      json: 'application/json;charset=utf-8',
      svg: 'image/svg+xml',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      ico: 'image/x-icon',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      ogg: 'audio/ogg',
      m4a: 'audio/mp4',
      mp4: 'video/mp4',
      webm: 'video/webm',
      woff: 'font/woff',
      woff2: 'font/woff2',
      ttf: 'font/ttf',
      otf: 'font/otf',
      txt: 'text/plain;charset=utf-8',
      xml: 'application/xml'
    },

    getMimeType(fileName) {
      const ext = (fileName.split('.').pop() || '').toLowerCase();
      return this.MIME_TYPES[ext] || 'application/octet-stream';
    },

    arrayBufferToDataUrl(buffer, mime) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Dosya kodlanamadı'));
        reader.readAsDataURL(new Blob([buffer], { type: mime }));
      });
    },

    decodeFileName(bytes, flags) {
      const isUtf8 = (flags & 0x0800) !== 0;
      if (isUtf8) return new TextDecoder('utf-8').decode(bytes);
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch (e) {
        try { return new TextDecoder('windows-1254').decode(bytes); }
        catch (e2) { return new TextDecoder('latin1').decode(bytes); }
      }
    },

    normalizeRelPath(rawPath, currentDir) {
      if (!rawPath) return '';
      let clean = rawPath.split('#')[0].split('?')[0].trim().replace(/\\/g, '/');
      if (clean.startsWith('/')) clean = clean.slice(1);
      const baseParts = currentDir ? currentDir.split('/').filter(Boolean) : [];
      const relParts = clean.split('/');
      for (const part of relParts) {
        if (!part || part === '.') continue;
        if (part === '..') baseParts.pop();
        else baseParts.push(part);
      }
      return baseParts.join('/');
    },

    isExternalOrSpecial(url) {
      return /^(data:|blob:|https?:|mailto:|tel:|javascript:|#)/i.test((url || '').trim());
    },

    createPathLookup(mapObj) {
      const lowerMap = {};
      const baseMap = {};
      Object.keys(mapObj).forEach(k => {
        lowerMap[k.toLowerCase()] = mapObj[k];
        const base = k.split('/').pop().toLowerCase();
        if (!baseMap[base]) baseMap[base] = mapObj[k];
      });
      return (rawRef, currentDir) => {
        if (!rawRef || this.isExternalOrSpecial(rawRef)) return null;
        const resolved = this.normalizeRelPath(rawRef, currentDir || '');
        if (mapObj[resolved] !== undefined) return mapObj[resolved];
        const clean = rawRef.split('#')[0].split('?')[0].trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\//, '');
        if (mapObj[clean] !== undefined) return mapObj[clean];
        if (lowerMap[resolved.toLowerCase()] !== undefined) return lowerMap[resolved.toLowerCase()];
        if (lowerMap[clean.toLowerCase()] !== undefined) return lowerMap[clean.toLowerCase()];
        const base = clean.split('/').pop().toLowerCase();
        return baseMap[base] !== undefined ? baseMap[base] : null;
      };
    },

    async parseZipEntries(arrayBuffer) {
      const view = new DataView(arrayBuffer);
      const totalLen = arrayBuffer.byteLength;
      if (totalLen < 22) throw new Error('Geçersiz veya boş ZIP dosyası.');

      const minSearch = Math.max(0, totalLen - 65557);
      let eocdOffset = -1;
      for (let i = totalLen - 22; i >= minSearch; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
          eocdOffset = i;
          break;
        }
      }
      if (eocdOffset === -1) {
        throw new Error('ZIP merkez dizini bulunamadı. Standart .zip arşivi yüklediğinizden emin olun.');
      }

      const entryCount = view.getUint16(eocdOffset + 10, true);
      const cdOffset = view.getUint32(eocdOffset + 16, true);

      const entries = [];
      let pos = cdOffset;

      for (let idx = 0; idx < entryCount; idx++) {
        if (pos + 46 > totalLen || view.getUint32(pos, true) !== 0x02014b50) {
          throw new Error('ZIP dosya başlığı okunamadı.');
        }

        const flags = view.getUint16(pos + 8, true);
        const compression = view.getUint16(pos + 10, true);
        const compressedSize = view.getUint32(pos + 20, true);
        const uncompressedSize = view.getUint32(pos + 24, true);
        const fileNameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        const localHeaderOffset = view.getUint32(pos + 42, true);

        const nameBytes = new Uint8Array(arrayBuffer, pos + 46, fileNameLen);
        const rawName = this.decodeFileName(nameBytes, flags).replace(/\\/g, '/');
        pos += 46 + fileNameLen + extraLen + commentLen;

        if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/') || rawName.endsWith('.DS_Store')) {
          continue;
        }
        if (localHeaderOffset + 30 > totalLen || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
          continue;
        }

        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;

        if (dataStart + compressedSize > totalLen) {
          throw new Error(`"${rawName}" dosyası arşiv sınırları dışında görünüyor.`);
        }

        const compressedSlice = new Uint8Array(arrayBuffer, dataStart, compressedSize);
        let rawData;

        if (compression === 0) {
          rawData = compressedSlice.slice().buffer;
        } else if (compression === 8) {
          if (typeof DecompressionStream === 'undefined') {
            throw new Error('Tarayıcınız yerleşik deflate-raw açmayı desteklemiyor. Güncel Chrome veya Edge kullanın.');
          }
          const ds = new DecompressionStream('deflate-raw');
          const decompressedStream = new Blob([compressedSlice]).stream().pipeThrough(ds);
          rawData = await new Response(decompressedStream).arrayBuffer();
        } else {
          throw new Error(`Desteklenmeyen ZIP sıkıştırma yöntemi (Kod: ${compression}). Standart Deflate kullanın.`);
        }

        entries.push({
          path: rawName,
          size: uncompressedSize || rawData.byteLength,
          buffer: rawData
        });
      }

      if (entries.length === 0) throw new Error('ZIP arşivi içinde okunabilir dosya bulunamadı.');
      return entries;
    },

    rewriteCssUrls(cssText, cssDir, lookupDataUrl) {
      return cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote, rawRef) => {
        if (!rawRef || this.isExternalOrSpecial(rawRef)) return full;
        const resolved = lookupDataUrl(rawRef, cssDir);
        return resolved ? `url("${resolved}")` : full;
      });
    },

    async buildPlayableHtmlFromZip(arrayBuffer) {
      const entries = await this.parseZipEntries(arrayBuffer);

      const htmlCandidates = entries
        .filter(e => /\.html?$/i.test(e.path))
        .sort((a, b) => {
          const aIsIndex = /(^|\/)index\.html?$/i.test(a.path) ? 0 : 1;
          const bIsIndex = /(^|\/)index\.html?$/i.test(b.path) ? 0 : 1;
          if (aIsIndex !== bIsIndex) return aIsIndex - bIsIndex;
          return a.path.split('/').length - b.path.split('/').length;
        });

      if (htmlCandidates.length === 0) {
        throw new Error('ZIP paketinin içinde bir index.html (veya .html) dosyası bulunamadı.');
      }

      const entryHtml = htmlCandidates[0];
      const baseDir = entryHtml.path.includes('/')
        ? entryHtml.path.slice(0, entryHtml.path.lastIndexOf('/') + 1)
        : '';

      const normalizedEntries = entries.map(e => {
        const rel = baseDir && e.path.startsWith(baseDir) ? e.path.slice(baseDir.length) : e.path;
        return { ...e, relPath: rel };
      });

      const textDecoder = new TextDecoder('utf-8');
      const cssMap = {};
      const jsMap = {};
      const assetDataMap = {};

      for (const item of normalizedEntries) {
        if (item.path === entryHtml.path) continue;
        if (/\.css$/i.test(item.relPath)) {
          cssMap[item.relPath] = textDecoder.decode(item.buffer);
        } else if (/\.m?js$/i.test(item.relPath)) {
          jsMap[item.relPath] = textDecoder.decode(item.buffer);
        } else {
          const mime = this.getMimeType(item.relPath);
          assetDataMap[item.relPath] = await this.arrayBufferToDataUrl(item.buffer, mime);
        }
      }

      const lookupAsset = this.createPathLookup(assetDataMap);
      const lookupCss = this.createPathLookup(cssMap);
      const lookupJs = this.createPathLookup(jsMap);

      const rawHtml = textDecoder.decode(entryHtml.buffer);
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawHtml, 'text/html');

      doc.querySelectorAll('link[href]').forEach(linkEl => {
        const relAttr = (linkEl.getAttribute('rel') || '').toLowerCase();
        const hrefVal = linkEl.getAttribute('href');
        if (!hrefVal || this.isExternalOrSpecial(hrefVal)) return;

        if (relAttr.includes('stylesheet') || /\.css(\?|#|$)/i.test(hrefVal)) {
          const cssText = lookupCss(hrefVal, '');
          if (cssText !== null) {
            const cssDir = hrefVal.includes('/')
              ? this.normalizeRelPath(hrefVal.slice(0, hrefVal.lastIndexOf('/') + 1), '')
              : '';
            let rewritten = this.rewriteCssUrls(cssText, cssDir, lookupAsset);
            rewritten = rewritten.replace(/(<)(\/style)/gi, '$1\\$2');
            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-inlined-from', hrefVal);
            styleEl.textContent = rewritten;
            linkEl.replaceWith(styleEl);
          }
        } else {
          const mappedAsset = lookupAsset(hrefVal, '');
          if (mappedAsset) linkEl.setAttribute('href', mappedAsset);
        }
      });

      doc.querySelectorAll('style').forEach(styleEl => {
        if (styleEl.hasAttribute('data-inlined-from')) return;
        styleEl.textContent = this.rewriteCssUrls(styleEl.textContent || '', '', lookupAsset);
      });

      doc.querySelectorAll('[style]').forEach(el => {
        const st = el.getAttribute('style');
        if (st && st.indexOf('url(') !== -1) {
          el.setAttribute('style', this.rewriteCssUrls(st, '', lookupAsset));
        }
      });

      ['img[src]', 'audio[src]', 'video[src]', 'source[src]'].forEach(sel => {
        doc.querySelectorAll(sel).forEach(el => {
          const srcVal = el.getAttribute('src');
          const mapped = lookupAsset(srcVal, '');
          if (mapped) el.setAttribute('src', mapped);
        });
      });

      const deferredScripts = [];
      doc.querySelectorAll('script[src]').forEach(scriptEl => {
        const srcVal = scriptEl.getAttribute('src');
        if (!srcVal || this.isExternalOrSpecial(srcVal)) return;
        const jsText = lookupJs(srcVal, '');
        if (jsText === null) return;

        const safeJs = jsText.replace(/(<)(\/script)/gi, '$1\\$2');
        const newScript = doc.createElement('script');
        const typeAttr = scriptEl.getAttribute('type');
        if (typeAttr) newScript.setAttribute('type', typeAttr);
        newScript.setAttribute('data-inlined-from', srcVal);
        newScript.textContent = safeJs;

        if (scriptEl.hasAttribute('defer')) {
          scriptEl.remove();
          deferredScripts.push(newScript);
        } else {
          scriptEl.replaceWith(newScript);
        }
      });

      if (deferredScripts.length > 0 && doc.body) {
        deferredScripts.forEach(s => doc.body.appendChild(s));
      }

      const runtimeAssetMap = {};
      Object.keys(assetDataMap).forEach(k => {
        runtimeAssetMap[k] = assetDataMap[k];
        runtimeAssetMap[k.toLowerCase()] = assetDataMap[k];
        const base = k.split('/').pop().toLowerCase();
        if (!runtimeAssetMap[base]) runtimeAssetMap[base] = assetDataMap[k];
      });

      const bootstrapScript = doc.createElement('script');
      bootstrapScript.textContent = `
        (function() {
          function makeMemStorage() {
            const store = Object.create(null);
            return {
              getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
              setItem(k, v) { store[String(k)] = String(v); },
              removeItem(k) { delete store[k]; },
              clear() { Object.keys(store).forEach(k => delete store[k]); },
              key(i) { return Object.keys(store)[i] || null; },
              get length() { return Object.keys(store).length; }
            };
          }
          ['localStorage', 'sessionStorage'].forEach(function(prop) {
            try {
              const s = window[prop];
              s.setItem('__matoyun_chk', '1');
              s.removeItem('__matoyun_chk');
            } catch (err) {
              try {
                Object.defineProperty(window, prop, { value: makeMemStorage(), configurable: true });
              } catch (e2) {}
            }
          });

          const ASSET_MAP = ${JSON.stringify(runtimeAssetMap)};
          function resolveAsset(raw) {
            if (typeof raw !== 'string') return raw;
            if (/^(data:|blob:|https?:|#)/i.test(raw.trim())) return raw;
            const clean = raw.split('#')[0].split('?')[0].trim().replace(/\\\\/g, '/').replace(/^\\.\\//, '').replace(/^\\//, '');
            if (ASSET_MAP[clean]) return ASSET_MAP[clean];
            if (ASSET_MAP[clean.toLowerCase()]) return ASSET_MAP[clean.toLowerCase()];
            const base = clean.split('/').pop().toLowerCase();
            return ASSET_MAP[base] || raw;
          }
          function rewriteCssVal(val) {
            if (typeof val !== 'string' || val.indexOf('url(') === -1) return val;
            return val.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/gi, function(full, q, ref) {
              const mapped = resolveAsset(ref);
              return mapped !== ref ? 'url("' + mapped + '")' : full;
            });
          }

          const origFetch = window.fetch;
          if (origFetch) {
            window.fetch = function(input, init) {
              if (typeof input === 'string') input = resolveAsset(input);
              return origFetch.call(this, input, init);
            };
          }
          const origXhrOpen = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = function(method, url) {
            const args = Array.from(arguments);
            if (typeof url === 'string') args[1] = resolveAsset(url);
            return origXhrOpen.apply(this, args);
          };
          const OrigAudio = window.Audio;
          if (OrigAudio) {
            window.Audio = function(src) {
              return new OrigAudio(typeof src === 'string' ? resolveAsset(src) : src);
            };
            window.Audio.prototype = OrigAudio.prototype;
          }
          [HTMLImageElement, HTMLAudioElement, HTMLSourceElement].forEach(function(Proto) {
            if (!Proto || !Proto.prototype) return;
            const desc = Object.getOwnPropertyDescriptor(Proto.prototype, 'src');
            if (desc && desc.set) {
              Object.defineProperty(Proto.prototype, 'src', {
                get: desc.get,
                set: function(v) { desc.set.call(this, resolveAsset(v)); },
                configurable: true
              });
            }
          });
          const origSetProp = CSSStyleDeclaration.prototype.setProperty;
          CSSStyleDeclaration.prototype.setProperty = function(prop, val, prio) {
            return origSetProp.call(this, prop, rewriteCssVal(val), prio);
          };
          ['cursor', 'background', 'backgroundImage'].forEach(function(prop) {
            const desc = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, prop);
            if (desc && desc.set) {
              Object.defineProperty(CSSStyleDeclaration.prototype, prop, {
                get: desc.get,
                set: function(v) { desc.set.call(this, rewriteCssVal(v)); },
                configurable: true
              });
            }
          });
        })();
      `;

      if (doc.head) {
        doc.head.insertBefore(bootstrapScript, doc.head.firstChild);
      }

      return {
        html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML,
        fileNames: normalizedEntries.map(e => e.relPath),
        entryFileName: entryHtml.relPath
      };
    }
  };

  /* VARSAYILAN SVG KAPAK TEMALARI */
  const COVER_SVGS = {
    'kesirler': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Kesirler">
        <defs><linearGradient id="ksBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f2942"/><stop offset="100%" stop-color="#1e3a5f"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#ksBg)"/>
        <rect x="295" y="276" width="50" height="14" rx="4" fill="#38bdf8"/>
        <polygon points="320,162 304,276 336,276" fill="#94a3b8"/>
        <line x1="150" y1="162" x2="490" y2="162" stroke="#e2e8f0" stroke-width="6" stroke-linecap="round"/>
        <circle cx="320" cy="162" r="10" fill="#38bdf8" stroke="#0f172a" stroke-width="3"/>
        <circle cx="185" cy="118" r="38" fill="#1e293b" stroke="#38bdf8" stroke-width="3"/>
        <path d="M185 118 L185 80 A38 38 0 0 1 185 156 Z" fill="#38bdf8"/>
        <text x="167" y="258" fill="#e2e8f0" font-family="monospace" font-size="22" font-weight="800">1/2</text>
        <text x="437" y="258" fill="#6ee7b7" font-family="monospace" font-size="22" font-weight="800">2/4</text>
        <text x="28" y="336" fill="#7dd3fc" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">KESİRLER • GÖRSEL MODELLEME</text>
      </svg>`,

    'olasilik': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Olasılık">
        <defs><linearGradient id="olBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#312e81"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#olBg)"/>
        <g transform="translate(205, 182)">
          <circle r="96" fill="#0f172a" stroke="#818cf8" stroke-width="4"/>
          <path d="M0 0 L0 -88 A88 88 0 0 1 88 0 Z" fill="#38bdf8"/>
          <path d="M0 0 L88 0 A88 88 0 0 1 0 88 Z" fill="#a78bfa"/>
          <path d="M0 0 L0 88 A88 88 0 0 1 -88 0 Z" fill="#34d399"/>
          <path d="M0 0 L-88 0 A88 88 0 0 1 0 -88 Z" fill="#fbbf24"/>
          <circle r="19" fill="#0f172a" stroke="#ffffff" stroke-width="3"/>
        </g>
        <text x="28" y="336" fill="#a5b4fc" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">OLASILIK • VERİ ANALİZİ</text>
      </svg>`,

    'denklemler': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Denklemler">
        <defs><linearGradient id="dnBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1c1917"/><stop offset="100%" stop-color="#431407"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#dnBg)"/>
        <rect x="205" y="138" width="232" height="58" rx="12" fill="#0c0a09" fill-opacity="0.82" stroke="#fb923c" stroke-width="2"/>
        <text x="234" y="176" fill="#fef3c7" font-family="monospace" font-size="26" font-weight="800">3x - 5 = 16</text>
        <text x="28" y="336" fill="#fdba74" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">CEBİR VE DENKLEMLER</text>
      </svg>`,

    'koordinat': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Koordinat Sistemi">
        <defs><linearGradient id="krBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#042f2e"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#krBg)"/>
        <line x1="60" y1="176" x2="580" y2="176" stroke="#2dd4bf" stroke-width="2.5"/>
        <line x1="320" y1="36" x2="320" y2="306" stroke="#2dd4bf" stroke-width="2.5"/>
        <circle cx="440" cy="104" r="9" fill="#2dd4bf" stroke="#ffffff" stroke-width="2.5"/>
        <text x="28" y="336" fill="#5eead4" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">KOORDİNAT SİSTEMİ</text>
      </svg>`,

    'acilar': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Geometri ve Açılar">
        <defs><linearGradient id="acBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#172554"/><stop offset="100%" stop-color="#1e3a8a"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#acBg)"/>
        <g fill="none" stroke="#e0f2fe" stroke-width="4" stroke-linejoin="round">
          <polygon points="90,264 205,112 320,264"/>
          <polygon points="320,264 435,112 550,264"/>
        </g>
        <text x="28" y="336" fill="#93c5fd" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">GEOMETRİ VE AÇILAR</text>
      </svg>`,

    'generic': `
      <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Matematik Eğitim Oyunu">
        <defs><linearGradient id="gnBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs>
        <rect width="640" height="360" fill="url(#gnBg)"/>
        <g stroke="#38bdf8" stroke-opacity="0.14" stroke-width="1">
          <path d="M0 60H640M0 120H640M0 180H640M0 240H640M0 300H640"/>
          <path d="M80 0V360M160 0V360M240 0V360M320 0V360M400 0V360M480 0V360M560 0V360"/>
        </g>
        <circle cx="320" cy="172" r="84" fill="none" stroke="#38bdf8" stroke-width="3" stroke-dasharray="10 6"/>
        <polygon points="320,98 388,216 252,216" fill="none" stroke="#60a5fa" stroke-width="3.5"/>
        <text x="275" y="190" fill="#f8fafc" font-family="monospace" font-size="24" font-weight="800">f(x)</text>
        <text x="28" y="336" fill="#94a3b8" font-family="monospace" font-size="13" font-weight="700" letter-spacing="1.4">HTML5 MATEMATİK MATERYALİ</text>
      </svg>`
  };

  /* BAŞLANGIÇTA BOŞ ARŞİV */
  const DEFAULT_GAMES = [];

  global.MatOyunData = {
    PackageDB,
    ZipGameEngine,
    COVER_SVGS,
    DEFAULT_GAMES
  };
})(window);