// ===========================================================================
// iPhone photos (HEIC) in browsers that can't open them by themselves.
// A HEIC file is a small container around pictures packed with the same codec
// as iPhone video (HEVC). iPhones cut each photo into 512 px tiles. This reads
// the container, hands the tiles to the video decoder already in the device,
// and joins them into an ordinary JPEG. Nothing is downloaded or sent anywhere.
// Safari and the iPhone app open HEIC directly and never get here.
// ===========================================================================
const Heic = {
  async is(blob) {
    const b = new Uint8Array(await blob.slice(0, 64).arrayBuffer()), s = (i) => String.fromCharCode(...b.subarray(i, i + 4));
    if (b.length < 16 || s(4) !== 'ftyp') return false;
    const end = Math.min(b.length, new DataView(b.buffer).getUint32(0));
    for (let i = 8; i + 4 <= end; i += i === 8 ? 8 : 4) if (/^(heic|heix|heim|heis|hevc|hevx)$/.test(s(i))) return true;
    return false;
  },

  parse(buf) {
    const d = new DataView(buf), u8 = (p) => d.getUint8(p), u16 = (p) => d.getUint16(p), u32 = (p) => d.getUint32(p);
    const tag = (p) => String.fromCharCode(u8(p), u8(p + 1), u8(p + 2), u8(p + 3));
    const un = (p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + u8(p + i); return v; };
    const boxes = (p, end) => {
      const out = [];
      while (p + 8 <= end) {
        let size = u32(p), h = 8; if (size === 1) { size = un(p + 8, 8); h = 16; } else if (size === 0) size = end - p;
        if (size < h || p + size > end) break;
        out.push({ type: tag(p + 4), p: p + h, end: p + size }); p += size;
      }
      return out;
    };
    const meta = boxes(0, buf.byteLength).find((b) => b.type === 'meta'); if (!meta) throw new Error('no picture list');
    const kids = boxes(meta.p + 4, meta.end), get = (t) => kids.find((b) => b.type === t);
    const pitm = get('pitm'), iinf = get('iinf'), iloc = get('iloc'), iprp = get('iprp'), iref = get('iref'), idat = get('idat');
    if (!pitm || !iinf || !iloc || !iprp) throw new Error('part of the file is missing');
    const primary = u8(pitm.p) ? u32(pitm.p + 4) : u16(pitm.p + 4);

    const types = new Map();
    for (const b of boxes(iinf.p + (u8(iinf.p) ? 8 : 6), iinf.end)) if (b.type === 'infe') {
      const v = u8(b.p); if (v < 2) continue;
      const id = v === 2 ? u16(b.p + 4) : u32(b.p + 4); types.set(id, tag(b.p + (v === 2 ? 8 : 10)));
    }

    const where = new Map(); {
      const v = u8(iloc.p); let p = iloc.p + 4; const a = u8(p), b = u8(p + 1); p += 2;
      const os = a >> 4, ls = a & 15, bs = b >> 4, xs = v ? b & 15 : 0;
      const n = v < 2 ? u16(p) : u32(p); p += v < 2 ? 2 : 4;
      for (let i = 0; i < n; i++) {
        const id = v < 2 ? u16(p) : u32(p); p += v < 2 ? 2 : 4;
        let how = 0; if (v) { how = u16(p) & 15; p += 2; }
        p += 2; const base = un(p, bs); p += bs; const c = u16(p), parts = []; p += 2;
        for (let k = 0; k < c; k++) { p += xs; const o = un(p, os); p += os; const l = un(p, ls); p += ls; parts.push([base + o, l]); }
        where.set(id, { how, parts });
      }
    }
    const data = (id) => {
      const w = where.get(id); if (!w || w.how > 1 || (w.how === 1 && !idat)) throw new Error('part of the picture is missing');
      const off = w.how === 1 ? idat.p : 0, lens = w.parts.map(([o, l]) => l || buf.byteLength - off - o), out = new Uint8Array(lens.reduce((x, y) => x + y, 0));
      let at = 0; w.parts.forEach(([o], i) => { out.set(new Uint8Array(buf, off + o, lens[i]), at); at += lens[i]; });
      return out;
    };

    const props = new Map(); {
      const k = boxes(iprp.p, iprp.end), co = k.find((b) => b.type === 'ipco'); if (!co) throw new Error('part of the file is missing');
      const all = boxes(co.p, co.end);
      for (const m of k.filter((b) => b.type === 'ipma')) {
        const v = u8(m.p), wide = u8(m.p + 3) & 1; let p = m.p + 8;
        for (let i = u32(m.p + 4); i > 0; i--) {
          const id = v ? u32(p) : u16(p); p += v ? 4 : 2; const list = [];
          for (let c = u8(p++); c > 0; c--) { const x = wide ? u16(p) & 0x7fff : u8(p) & 0x7f; p += wide ? 2 : 1; if (all[x - 1]) list.push(all[x - 1]); }
          props.set(id, list);
        }
      }
    }
    const prop = (id, t) => (props.get(id) || []).find((b) => b.type === t);

    let tiles = [primary], cols = 1, rows = 1, w, h;
    const type = types.get(primary);
    if (type === 'grid') {
      const g = data(primary), gv = new DataView(g.buffer), big = g[1] & 1; rows = g[2] + 1; cols = g[3] + 1;
      w = big ? gv.getUint32(4) : gv.getUint16(4); h = big ? gv.getUint32(8) : gv.getUint16(6);
      tiles = null;
      if (iref) { const wide = u8(iref.p); for (const b of boxes(iref.p + 4, iref.end)) if (b.type === 'dimg') { const s = wide ? 4 : 2; if (un(b.p, s) === primary) { tiles = []; const c = u16(b.p + s); for (let i = 0; i < c; i++) tiles.push(un(b.p + s + 2 + i * s, s)); } } }
      if (!tiles || tiles.length < rows * cols) throw new Error('some tiles are missing');
      tiles = tiles.slice(0, rows * cols);
    } else if (type === 'hvc1') { const s = prop(primary, 'ispe'); w = s && u32(s.p + 4); h = s && u32(s.p + 8); }
    else throw new Error('this kind of HEIC file isn’t supported');

    const cfg = prop(tiles[0], 'hvcC'), ts = prop(tiles[0], 'ispe'); if (!cfg || !ts || !w || !h) throw new Error('the picture’s size is missing');
    const turns = []; for (const b of props.get(primary) || []) { if (b.type === 'irot') turns.push(['turn', u8(b.p) & 3]); if (b.type === 'imir') turns.push(['flip', u8(b.p) & 1]); }
    const config = new Uint8Array(buf.slice(cfg.p, cfg.end)); let color = null, sig = this.signal(config);
    for (const id of new Set([tiles[0], primary])) for (const b of (props.get(id) || []).filter((q) => q.type === 'colr')) {
      if (/^(prof|rICC)$/.test(tag(b.p))) color = this.profile(new Uint8Array(buf, b.p + 4, b.end - b.p - 4));
      else if (tag(b.p) === 'nclx') sig = { primaries: u16(b.p + 4), transfer: u16(b.p + 6), matrix: u16(b.p + 8), full: !!(u8(b.p + 10) & 128) };
    }
    if (sig && sig.primaries === 12) color = 'p3';
    // Decoders tend to assume TV brightness range and miss that iPhone photos use the full range, which adds contrast. Say it outright.
    const space = {
      fullRange: sig ? sig.full : color === 'p3', matrix: { 1: 'bt709', 9: 'bt2020-ncl' }[sig && sig.matrix] || 'smpte170m',
      primaries: color === 'p3' ? 'smpte432' : (sig && sig.primaries === 9 ? 'bt2020' : 'bt709'), transfer: { 16: 'pq', 18: 'hlg' }[sig && sig.transfer] || 'iec61966-2-1'
    };
    return { w, h, cols, rows, tw: u32(ts.p + 4), th: u32(ts.p + 8), config, space, chunks: () => tiles.map(data), turns, color };
  },

  // iPhones label their photos Display P3. The name inside the colour profile is enough to tell.
  profile(b) { let s = ''; for (let i = 0; i < Math.min(b.length, 4096); i++) if (b[i] > 31 && b[i] < 127) s += String.fromCharCode(b[i]); return /Display P3/.test(s) ? 'p3' : null; },

  // Reads the brightness range and colour numbers from the HEVC header (the SPS). Gives null if the header can't be read.
  signal(c) {
    try {
      let nal = null;
      for (let p = 23, a = c[22]; a > 0; a--) { const kind = c[p] & 63; let n = c[p + 1] << 8 | c[p + 2]; p += 3; for (; n > 0; n--) { const l = c[p] << 8 | c[p + 1]; p += 2; if (kind === 33 && !nal) nal = c.subarray(p, p + l); p += l; } }
      if (!nal) return null;
      const b = []; for (let i = 2, z = 0; i < nal.length; i++) { if (z >= 2 && nal[i] === 3) { z = 0; continue; } z = nal[i] ? 0 : z + 1; b.push(nal[i]); }
      let at = 0;
      const u = (n) => { let v = 0; for (; n > 0; n--, at++) { if (at >> 3 >= b.length) throw new Error('header ended early'); v = v * 2 + (b[at >> 3] >> (7 - (at & 7)) & 1); } return v; };
      const ue = () => { let z = 0; while (!u(1)) if (++z > 32) throw new Error('bad number'); return 2 ** z - 1 + u(z); };
      u(4); const subs = u(3); u(1); u(96);
      const has = []; for (let i = 0; i < subs; i++) has.push([u(1), u(1)]); if (subs) for (let i = subs; i < 8; i++) u(2);
      for (const [x, y] of has) { if (x) u(88); if (y) u(8); }
      ue(); if (ue() === 3) u(1); ue(); ue(); if (u(1)) for (let i = 0; i < 4; i++) ue();
      ue(); ue(); const poc = ue() + 4; for (let i = u(1) ? 0 : subs; i <= subs; i++) { ue(); ue(); ue(); }
      for (let i = 0; i < 6; i++) ue();
      if (u(1) && u(1)) for (let s = 0; s < 4; s++) for (let m = 0; m < 6; m += s === 3 ? 3 : 1) { if (!u(1)) ue(); else { if (s > 1) ue(); for (let i = Math.min(64, 1 << (4 + s * 2)); i > 0; i--) ue(); } }
      u(2); if (u(1)) { u(8); ue(); ue(); u(1); }
      const sets = ue(), size = []; if (sets > 64) return null;
      for (let i = 0; i < sets; i++) {
        let n = 0;
        if (i && u(1)) { u(1); ue(); for (let j = 0; j <= size[i - 1]; j++) if (u(1) || u(1)) n++; }
        else { n = ue(); n += ue(); if (n > 32) return null; for (let j = 0; j < n; j++) { ue(); u(1); } }
        size.push(n);
      }
      if (u(1)) for (let n = ue(); n > 0; n--) u(poc + 1);
      u(2);
      const out = { primaries: 2, transfer: 2, matrix: 2, full: false };
      if (u(1)) {
        if (u(1) && u(8) === 255) u(32);
        if (u(1)) u(1);
        if (u(1)) { u(3); out.full = !!u(1); if (u(1)) { out.primaries = u(8); out.transfer = u(8); out.matrix = u(8); } }
      }
      return out;
    } catch (e) { return null; }
  },

  codec(c) {
    let r = 0; const f = ((c[2] << 24) | (c[3] << 16) | (c[4] << 8) | c[5]) >>> 0; for (let i = 0; i < 32; i++) if (f & (1 << i)) r |= 1 << (31 - i);
    const lim = Array.from(c.subarray(6, 12)); while (lim.length && !lim[lim.length - 1]) lim.pop();
    return ['hvc1', ['', 'A', 'B', 'C'][c[1] >> 6] + (c[1] & 31), (r >>> 0).toString(16).toUpperCase(), ((c[1] >> 5) & 1 ? 'H' : 'L') + c[12], ...lim.map((x) => x.toString(16).toUpperCase())].join('.');
  },

  async toJpeg(blob) {
    const pic = this.parse(await blob.arrayBuffer());
    const cannot = () => Object.assign(new Error('this device’s browser can’t decode HEIC photos'), { cannot: true });
    if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') throw cannot();
    // iPhone photos are marked "still picture". Some browsers only list the ordinary video name for the same thing, so that is tried second.
    let config = null;
    for (const codec of [this.codec(pic.config), (pic.config[2] & 0x40) ? 'hvc1.1.6.L120.90' : '']) {
      if (!codec) continue;
      const c = { codec, codedWidth: pic.tw, codedHeight: pic.th, description: pic.config, colorSpace: pic.space };
      try { if ((await VideoDecoder.isConfigSupported(c)).supported) { config = c; break; } } catch (e) { }
    }
    if (!config) throw cannot();

    // Very large photos (48 megapixels) are joined at half size, which is still bigger than the editor uses.
    const half = pic.w * pic.h > 3e7 && pic.tw % 2 === 0 && pic.th % 2 === 0 ? 2 : 1, W = Math.round(pic.w / half), H = Math.round(pic.h / half);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const wide = pic.color === 'p3', x = c.getContext('2d', wide ? { colorSpace: 'display-p3' } : {}); if (!x) throw new Error('there isn’t enough memory for this photo');
    const chunks = pic.chunks(); let drawn = 0, fail = null, stop;
    const failed = new Promise((_, rej) => { stop = rej; }); failed.catch(() => { });
    const dec = new VideoDecoder({
      output: (f) => { const i = f.timestamp / 1000; try { x.drawImage(f, (i % pic.cols) * pic.tw / half, Math.floor(i / pic.cols) * pic.th / half, pic.tw / half, pic.th / half); drawn++; } catch (e) { fail = e; } f.close(); },
      error: (e) => { fail = e; stop(e); }
    });
    try {
      dec.configure(config);
      chunks.forEach((data, i) => dec.decode(new EncodedVideoChunk({ type: 'key', timestamp: i * 1000, data })));
      let t; await Promise.race([dec.flush(), failed, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('decoding took too long')), 30000); })]); clearTimeout(t);
    } finally { if (dec.state !== 'closed') dec.close(); }
    if (fail || drawn !== chunks.length) throw fail || new Error('part of the photo could not be decoded');

    let out = c;
    for (const [what, n] of pic.turns) {
      if (what === 'turn' && !n) continue;
      const s = out, q = document.createElement('canvas'), side = what === 'turn' && n % 2 === 1; q.width = side ? s.height : s.width; q.height = side ? s.width : s.height;
      const g = q.getContext('2d', wide ? { colorSpace: 'display-p3' } : {}); g.translate(q.width / 2, q.height / 2);
      if (what === 'turn') g.rotate(-n * Math.PI / 2); else if (n) g.scale(-1, 1); else g.scale(1, -1);
      g.drawImage(s, -s.width / 2, -s.height / 2); s.width = s.height = 0; out = q;
    }
    const jpg = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.95)); out.width = out.height = 0;
    if (!jpg) throw new Error('there isn’t enough memory for this photo');
    return jpg;
  }
};
