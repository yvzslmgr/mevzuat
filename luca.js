// Luca banka yardımcısı: ekstre metnini okur, hareketlere hesap önerir, Luca'ya aktarılacak fiş satırlarını üretir.
// Tutarlar kuruş cinsinden tam sayıdır. Kurallar ve fiş örnekleri: data/luca-banka.json. Test: node scripts/luca/test.mjs
(function () {
'use strict';

const HARF = { İ: 'I', I: 'I', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O', Ç: 'C', Â: 'A', Î: 'I', Û: 'U' };
// Karşılaştırma biçimi: büyük harf, Türkçe harfsiz, noktalama yerine boşluk
function norm(s) {
  return String(s ?? '').toLocaleUpperCase('tr-TR').replace(/[İIŞĞÜÖÇÂÎÛ]/g, (c) => HARF[c]).replace(/[^A-Z0-9]+/g, ' ').trim();
}
// Kelime başından eşleşir ("MAAS" → "MAASI"); "=" ile başlayan anahtar tam kelime ister ("=KDV")
function gecer(metin, anahtar) {
  const tam = anahtar[0] === '=';
  const a = norm(anahtar);
  if (!a) return false;
  return tam ? ` ${metin} `.includes(` ${a} `) : ` ${metin}`.includes(` ${a}`);
}

// "1.234,56", "1,234.56", "-850,50 TL", "(45,00)" → kuruş; sayı değilse null
function kurus(s) {
  let t = String(s ?? '').replace(/[\s\u00a0]/g, '').replace(/(TL|TRY|₺)/gi, '');
  if (!t) return null;
  let isaret = 1;
  if (/^\(.*\)$/.test(t)) { isaret = -1; t = t.slice(1, -1); }
  if (/^[-−]|[-−]$/.test(t)) { isaret = -isaret; }
  t = t.replace(/^[-−+]|[-−+]$/g, '');
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const v = t.lastIndexOf(','), n = t.lastIndexOf('.');
  let tam = t, kes = '';
  const ay = Math.max(v, n);
  if (ay >= 0) {
    const son = t.length - ay - 1;
    const ikisi = v >= 0 && n >= 0;
    // Tek tür ayraç: ardından tam 3 hane varsa binlik, yoksa ondalık sayılır
    const binlik = !ikisi && son === 3;
    if (!binlik) { tam = t.slice(0, ay); kes = t.slice(ay + 1); }
  }
  if (kes.length > 2 && /[1-9]/.test(kes.slice(2))) return null;
  if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(tam) || /[.,]/.test(kes)) return null;
  return isaret * (Number(tam.replace(/[.,]/g, '')) * 100 + Number((kes + '00').slice(0, 2)));
}
// Kuruş → "12000,00" (Luca dosyası) ya da "12.000,00" (ekran)
function yaz(k, binlik) {
  const a = Math.abs(k), tam = String(Math.floor(a / 100));
  return (k < 0 ? '-' : '') + (binlik ? tam.replace(/\B(?=(\d{3})+$)/g, '.') : tam) + ',' + String(a % 100).padStart(2, '0');
}
// Tarihi "gg.aa.yyyy" yapar; geçersizse null
function tarih(s) {
  const t = String(s ?? '').trim();
  let m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:[\sT-]+\d{1,2}[:.]\d{2}.*)?$/), g, a, y;
  if (m) [, g, a, y] = m;
  else if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[\sT].*)?$/))) [, y, a, g] = m;
  else return null;
  if (y.length === 2) y = '20' + y;
  const d = new Date(+y, +a - 1, +g);
  if (d.getFullYear() !== +y || d.getMonth() !== +a - 1 || d.getDate() !== +g) return null;
  return `${g.padStart(2, '0')}.${a.padStart(2, '0')}.${y}`;
}

// Ayraçlı metni hücrelere böler; tırnaklı hücreleri tanır
function hucreler(metin) {
  const ilk = metin.split(/\r?\n/).filter((x) => x.trim()).slice(0, 10).join('\n');
  const ay = ['\t', ';', '|'].map((c) => [c, ilk.split(c).length - 1]).sort((a, b) => b[1] - a[1])[0];
  if (!ay[1]) return [];
  const satirlar = [[]];
  let h = '', tirnak = false;
  for (let i = 0; i < metin.length; i++) {
    const c = metin[i];
    if (tirnak) {
      if (c === '"' && metin[i + 1] === '"') { h += '"'; i++; } else if (c === '"') tirnak = false; else h += c;
    } else if (c === '"' && !h.trim()) { tirnak = true; h = ''; }
    else if (c === ay[0]) { satirlar.at(-1).push(h); h = ''; }
    else if (c === '\n') { satirlar.at(-1).push(h); h = ''; satirlar.push([]); }
    else if (c !== '\r') h += c;
  }
  satirlar.at(-1).push(h);
  return satirlar.map((s) => s.map((x) => x.replace(/\s+/g, ' ').trim())).filter((s) => s.some(Boolean));
}

const BASLIK = {
  tarih: ['ISLEM TARIHI', 'TARIH'], aciklama: ['ACIKLAMA', 'ISLEM ACIKLAMASI', 'DETAY'], bakiye: ['BAKIYE'],
  giris: ['GIRIS', 'GELEN', 'YATAN', 'ALACAK'], cikis: ['CIKIS', 'GIDEN', 'CEKILEN', 'BORC'], tutar: ['TL KARSILIGI', 'TL TUTARI', 'TL TUTAR', 'ISLEM TUTARI', 'TUTAR', 'TUTARI', 'MIKTAR'],
};
const YON = ['BORC ALACAK', 'B A', 'A B', 'ALACAK BORC', 'YON', 'ISLEM YONU'];
// Yön sütunu değeri: bankanın gözünden B (borç) çıkış, A (alacak) giriş
const YONDEGER = { B: -1, BORC: -1, '-': -1, CIKIS: -1, GIDEN: -1, A: 1, ALACAK: 1, '+': 1, GIRIS: 1, GELEN: 1 };
const yonOku = (s) => YONDEGER[norm(s) || String(s ?? '').trim()] ?? null;
function baslikBul(satirlar) {
  for (let i = 0; i < Math.min(satirlar.length, 30); i++) {
    const n = satirlar[i].map(norm), kol = {};
    const y = n.findIndex((x, j) => YON.includes(x) && satirlar.slice(i + 1).every((s) => !s[j] || yonOku(s[j]) !== null));
    if (y >= 0) kol.yon = y;
    for (const [k, adlar] of Object.entries(BASLIK)) {
      for (const ad of adlar) {
        const j = n.findIndex((x, ix) => !Object.values(kol).includes(ix) && x && (x === ad || x.startsWith(ad + ' ') || (k !== 'tutar' && x.endsWith(' ' + ad)) || (k === 'tutar' && x.endsWith(ad))));
        if (j >= 0) { kol[k] = j; break; }
      }
    }
    if (kol.tarih !== undefined && kol.aciklama !== undefined && (kol.tutar !== undefined || (kol.giris !== undefined && kol.cikis !== undefined))) {
      // Döviz ekstresi: TL karşılığı alındıysa bakiye başka para biriminde olabilir, zincire katılmaz
      const doviz = n.some((x) => /DOVIZ|\bUSD\b|\bEUR\b|\bKUR\b/.test(x));
      if (doviz && kol.tutar !== undefined && /^TL /.test(n[kol.tutar])) delete kol.bakiye;
      return { satir: i, kol, doviz };
    }
    // Başlık var ama tutar sütunu tanınmadı: tahmin yürütülmez
    if (kol.tarih !== undefined && kol.aciklama !== undefined) return { satir: i, eksik: true };
  }
  return null;
}
// Başlıksız yapıştırma: sütunları içeriğinden tahmin eder
function kolonTahmin(satirlar) {
  const veri = satirlar.filter((s) => s.some((x) => tarih(x)));
  if (!veri.length) return null;
  const en = Math.max(...veri.map((s) => s.length));
  const kol = {}, sayi = [];
  let uzun = 0;
  for (let j = 0; j < en; j++) {
    const d = veri.map((s) => s[j] || '').filter(Boolean);
    if (!d.length) continue;
    if (d.every((x) => tarih(x))) { kol.tarih ??= j; continue; }
    if (d.every((x) => yonOku(x) !== null)) { kol.yon ??= j; continue; }
    if (d.every((x) => kurus(x) !== null) && (d.some((x) => /[.,]\d{1,2}\D*$/.test(x)))) { sayi.push(j); continue; }
    const u = d.reduce((t, x) => t + x.replace(/[\d\W]/g, '').length, 0) / d.length;
    if (u > uzun) { uzun = u; kol.aciklama = j; }
  }
  if (sayi.length === 1) kol.tutar = sayi[0];
  else if (sayi.length === 2) [kol.tutar, kol.bakiye] = sayi;
  else if (sayi.length === 3) [kol.giris, kol.cikis, kol.bakiye] = sayi;
  else return null;
  return kol.tarih !== undefined && kol.aciklama !== undefined && sayi.length ? { satir: -1, kol } : null;
}

// Bakiye zinciri: önceki bakiye + hareket = bakiye
function zincir(h, devir) {
  let once = devir, hata = 0, bakilan = 0;
  const kirik = [];
  h.forEach((x, i) => {
    if (x.bakiye === null) { once = once === null ? null : once + x.tutar; return; }
    if (once !== null) { bakilan++; if (once + x.tutar !== x.bakiye) { hata++; kirik.push(i); } }
    once = x.bakiye;
  });
  return { hata, bakilan, kirik };
}

// Ekstre metni → hareketler. tutar: bankaya giriş +, çıkış −
function ekstreOku(metin) {
  const satirlar = hucreler(String(metin ?? '').replace(/^\ufeff/, ''));
  const uyari = [], atlanan = [];
  if (!satirlar.length) return { hareketler: [], devir: null, son: null, uyari: ['Tablo bulunamadı. Excel’de hücreleri seçip kopyalayın ya da noktalı virgülle ayrılmış CSV yapıştırın.'], atlanan, zincir: null };
  const b = baslikBul(satirlar) || kolonTahmin(satirlar);
  if (!b || b.eksik) return { hareketler: [], devir: null, son: null, uyari: ['Tarih, açıklama ve tutar sütunları anlaşılamadı. Başlık satırını da (Tarih, Açıklama, Giriş, Çıkış, Bakiye ya da Tutar) kopyalayın.'], atlanan, zincir: null };
  const { kol } = b;
  let devir = null, h = [];
  satirlar.slice(b.satir + 1).forEach((s) => {
    const al = (k) => (kol[k] === undefined ? '' : s[kol[k]] || '');
    const t = tarih(al('tarih')), aciklama = al('aciklama');
    const bakiye = kurus(al('bakiye'));
    let tutar = null;
    if (kol.tutar !== undefined) tutar = kurus(al('tutar'));
    else {
      const g = kurus(al('giris')), c = kurus(al('cikis'));
      if (g !== null || c !== null) tutar = Math.abs(g || 0) - Math.abs(c || 0);
    }
    if (tutar && kol.yon !== undefined && kol.tutar !== undefined) { const y = yonOku(al('yon')); if (y) tutar = y * Math.abs(tutar); }
    if (!tutar) {
      if (bakiye !== null && /\b(DEVIR|DEVREDEN|ACILIS|ONCEKI)/.test(norm(s.join(' ')))) { devir = bakiye; return; }
      if (t || tutar === 0) atlanan.push(s.join(' | '));
      return;
    }
    if (!t) { atlanan.push(s.join(' | ')); return; }
    h.push({ tarih: t, aciklama, tutar, bakiye });
  });
  if (!h.length) return { hareketler: [], devir, son: null, uyari: ['Hareket satırı bulunamadı.'], atlanan, zincir: null };

  // Sütun yönü ve sıralama bankadan bankaya değişir: bakiye zincirini tutturan düzen seçilir
  const dene = [{ l: h, ad: '' }];
  dene.push({ l: [...h].reverse(), ad: 'Ekstre yeniden eskiye sıralıydı; eskiden yeniye çevrildi.' });
  const ters = h.map((x) => ({ ...x, tutar: -x.tutar }));
  const yon = 'Giriş ve çıkış sütunları bakiyeye göre yer değiştirdi.';
  if (kol.tutar === undefined || kol.yon !== undefined) dene.push({ l: ters, ad: yon }, { l: [...ters].reverse(), ad: yon + ' Ekstre eskiden yeniye çevrildi.' });
  // Tutarlar işaretsizse yön, bakiyenin artıp azalmasından bulunur
  const isaretsiz = kol.tutar !== undefined && kol.yon === undefined && h.every((x) => x.tutar > 0);
  if (isaretsiz) {
    for (const l of [h, [...h].reverse()]) {
      let once = devir;
      const y = l.map((x) => { const s = once !== null && x.bakiye !== null && x.bakiye < once ? { ...x, tutar: -x.tutar } : x; once = x.bakiye; return s; });
      dene.push({ l: y, ad: 'Tutarlar işaretsizdi; giriş ve çıkış bakiyeden bulundu.' + (devir === null ? ' Devir satırı olmadığı için ilk satırın yönünü kontrol edin.' : '') });
    }
  }
  const puan = dene.map((d) => ({ ...d, z: zincir(d.l, devir) }));
  let sec = puan[0];
  for (const p of puan) if (p.z.bakilan && p.z.hata < sec.z.hata) sec = p;
  // Zincir hiçbir düzende tutmuyorsa satırlara dokunulmaz
  if (sec !== puan[0] && sec.z.hata > sec.z.bakilan / 4) sec = puan[0];
  h = sec.l;
  if (sec.ad) uyari.push(sec.ad);
  const z = sec.z;
  z.kirik.forEach((i) => { h[i].kirik = true; });
  if (!z.bakilan) uyari.push('Bakiye sütunu olmadığı için eksik ya da yanlış satır denetlenemedi; giriş ve çıkış toplamını bankayla karşılaştırın.');
  if (b.satir < 0) uyari.push('Başlık satırı yoktu; sütunlar içeriğe göre tahmin edildi. İlk satırları kontrol edin.');
  if (isaretsiz && (!z.bakilan || z.hata > z.bakilan / 4)) return { hareketler: [], devir, son: null, uyari: ['Tutar sütununda hiç eksi yok; giriş ile çıkış ayırt edilemedi. Bakiye sütununu da kopyalayın ya da giriş ve çıkışı ayrı sütunda yapıştırın.'], atlanan, zincir: null };
  if (b.doviz) uyari.push('Döviz ekstresi görünüyor. TL karşılığı sütunu yoksa tutarlar dövizdir; TL fişine aktarmayın. Kur farkını ve BSMV’yi ayrıca kontrol edin.');
  const gorulen = new Map();
  h.forEach((x) => {
    const k = `${x.tarih}|${x.tutar}|${norm(x.aciklama)}`;
    if (gorulen.has(k)) { x.tekrar = true; gorulen.get(k).tekrar = true; } else gorulen.set(k, x);
  });
  if (devir === null && h[0].bakiye !== null) devir = h[0].bakiye - h[0].tutar;
  const giris = h.reduce((t, x) => t + (x.tutar > 0 ? x.tutar : 0), 0), cikis = h.reduce((t, x) => t - (x.tutar < 0 ? x.tutar : 0), 0);
  return { hareketler: h, devir, giris, cikis, son: h.at(-1).bakiye, uyari, atlanan, zincir: z };
}

// "ÖRNEK TİCARET = 120.01" satırları → [{ad, hesap}]
function cariOku(metin) {
  return String(metin ?? '').split('\n').map((s) => {
    const m = s.match(/^(.*?)\s*[=;\t]\s*([\d.]+)\s*$/);
    return m && norm(m[1]) ? { ad: m[1].trim(), n: norm(m[1]), hesap: m[2] } : null;
  }).filter(Boolean).sort((a, b) => b.n.length - a.n.length);
}

// Luca ana hesaba kayıt kabul etmez: ofisin yazdığı alt hesap (ör. 770 → 770.01) kullanılır
const altHesap = (ayar, h) => (/^\d{3}(\.\d+)+$/.test(ayar.kod?.[h] || '') ? ayar.kod[h] : h);
// Hareketlere karşı hesap önerir. durum: 'tamam' | 'kontrol' | 'belirsiz'
function oner(D, hareketler, ayar = {}) {
  const cari = cariOku(ayar.cari);
  const kod = (h) => altHesap(ayar, h);
  return hareketler.map((x) => {
    const n = norm(x.aciklama), yon = x.tutar > 0 ? 'giris' : 'cikis';
    const uyan = (k) => (!k.yon || k.yon === yon) && k.kelimeler.some((a) => gecer(n, a)) && !(k.haric || []).some((a) => gecer(n, a));
    const sonuc = (o) => ({ ...x, yon, ...o });
    const kural = (k) => sonuc({ hesap: kod(k.hesap), ana: k.hesap, durum: k.kontrol ? 'kontrol' : 'tamam', ad: k.ad, fis: k.fis, neden: k.neden, not: k.kontrol || '', stopaj: !!k.stopaj });
    // Masraf satırında müşteri adı da geçebilir; bu yüzden masraf kuralları cari eşlemeden önce gelir
    const once = D.kurallar.find((k) => k.once && uyan(k));
    if (once) return kural(once);
    const c = cari.find((y) => ` ${n} `.includes(` ${y.n} `));
    if (c) {
      const ana = c.hesap.split('.')[0];
      const ters = (yon === 'cikis' && ['120', '340', '331'].includes(ana)) || (yon === 'giris' && ['320', '159', '131'].includes(ana));
      return sonuc({ hesap: c.hesap, durum: ters ? 'kontrol' : 'tamam', ad: `Cari: ${c.ad}`, neden: 'Cari listenizdeki ad açıklamada geçiyor.', not: ters ? 'Yön alışılmışın tersi: iade ya da borç kapatma olabilir. Dekonta bakın.' : '' });
    }
    const k = D.kurallar.find((y) => !y.once && uyan(y));
    if (k) return kural(k);
    const bel = D.belirsiz[yon];
    return sonuc({ hesap: bel.hesap, durum: 'belirsiz', ad: bel.ad, fis: bel.fis, neden: bel.neden, not: bel.not });
  });
}

const temiz = (s) => String(s ?? '').replace(/[;"\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[=+\-@]+\s*/, '').slice(0, 200);

// Önerilen hareketler → fiş satırları (her hareket ayrı fiş)
function fisYap(D, oneriler, ayar = {}) {
  const banka = ayar.banka || D.varsayilan.banka, onek = temiz(ayar.onek) || D.varsayilan.onek;
  const hane = Math.max(2, String(oneriler.length).length);
  return oneriler.map((x, i) => {
    const no = `${onek}-${String(i + 1).padStart(hane, '0')}`, t = Math.abs(x.tutar), a = temiz(x.aciklama) || 'BANKA HAREKETİ';
    const s = (hesap, borc, alacak, ek = '') => ({ no, tarih: x.tarih, hesap, aciklama: a + ek, borc, alacak });
    if (x.yon === 'cikis') return [s(x.hesap, t, 0), s(banka, 0, t)];
    const oran = x.stopaj ? Number(String(ayar.stopaj ?? D.varsayilan.stopaj).replace(',', '.')) : 0;
    if (oran > 0 && oran < 100) {
      const brut = Math.round((t * 100) / (100 - oran));
      return [s(banka, t, 0, ' (NET)'), s(altHesap(ayar, D.varsayilan.stopajHesabi), brut - t, 0, ' (STOPAJ)'), s(x.hesap, 0, brut, ' (BRÜT)')].filter((y) => y.borc || y.alacak);
    }
    return [s(banka, t, 0), s(x.hesap, 0, t)];
  });
}
const SUTUN = ['Fiş No', 'Fiş Tarihi', 'Hesap Kodu', 'Açıklama', 'Borç', 'Alacak'];
const satirYaz = (s, ay) => [s.no, s.tarih, s.hesap, s.aciklama, yaz(s.borc), yaz(s.alacak)].join(ay);
// Luca bir yüklemede en çok 50 fiş ve 400 satır kabul eder; dosyalar buna göre bölünür
function dosyalar(D, fisler) {
  const parca = [];
  let l = [], n = 0;
  for (const f of fisler) {
    if (l.length >= D.varsayilan.enCokFis || n + f.length > D.varsayilan.enCokSatir) { parca.push(l); l = []; n = 0; }
    l.push(f); n += f.length;
  }
  if (l.length) parca.push(l);
  return parca.map((p) => {
    const s = p.flat();
    return { fis: p.length, satir: s.length, ilk: p[0][0].no, son: p.at(-1)[0].no, csv: '\ufeff' + [SUTUN.join(';'), ...s.map((x) => satirYaz(x, ';'))].join('\r\n') + '\r\n', tablo: s.map((x) => satirYaz(x, '\t')).join('\n') };
  });
}

globalThis.LucaBanka = { norm, kurus, yaz, tarih, ekstreOku, cariOku, oner, fisYap, dosyalar };
})();
