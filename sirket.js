// Şirket evrak motoru: sirket.json verisinden evrak listesi, dilekçe ve karar örnekleri üretir.
// Hem uygulamada (<script src="sirket.js">) hem Node'da (scripts/sirket/evrak.mjs) kullanılır. İlk taslak: OmniRoute gemini-3.8-flash.
(() => {
// Boş kalması doğal olan alanlar: yerine nokta konmaz
const BOS_OLABILIR = new Set(['donemBaslik', 'ibraOyNotu']);

// Şablon içerisindeki {{anahtar}} alanlarını değerler ile doldurur
function doldur(metin, degerler, eksik) {
  if (!metin || typeof metin !== 'string') return '';
  return metin.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_, k) => {
    const anahtar = k.trim();
    const val = degerler ? degerler[anahtar] : undefined;
    if (val === '' && BOS_OLABILIR.has(anahtar)) return '';
    if (val === undefined || val === null || val === '') {
      if (eksik && typeof eksik.add === 'function') eksik.add(anahtar);
      return '..........';
    }
    return String(val);
  });
}

// Birden çok imzacı varsa şablondaki imza bölümünü (ad – sıfat, T.C. no, İmza) her kişi için ayrı yazar.
// Kişi değerleri {{basvuran#0}}, {{tckn#1}} gibi anahtarlarla doldurulur.
function imzaCogalt(metin, kisiler) {
  if (!metin || !kisiler || kisiler.length < 2) return metin;
  return metin.replace(/^\{\{basvuran\}\}[^\n]*\n(?:(?!İmza)[^\n]*\n){0,3}İmza[^\n]*/gm, (blok) => {
    if (/\{\{(?!basvuran\}|sifat\}|tckn\})/.test(blok)) return blok;
    return kisiler.map((_, i) => blok.replace(/\{\{(basvuran|sifat|tckn)\}\}/g, `{{$1#${i}}}`)).join('\n\n');
  });
}
function imzaDegerleri(kisiler) {
  const v = {
    basvuran: kisiler.map(k => k.ad).join(', '),
    sifat: [...new Set(kisiler.map(k => k.sifat).filter(Boolean))].join(', '),
    tckn: kisiler.map(k => k.tckn).filter(Boolean).join(', ')
  };
  kisiler.forEach((k, i) => { v[`basvuran#${i}`] = k.ad; v[`sifat#${i}`] = k.sifat; v[`tckn#${i}`] = k.tckn; });
  return v;
}

// Seçilen tür ve işlemlere göre zorunlu / gerekli alan listesini döndürür
function gerekliAlanlar(D, tur, islemIds = []) {
  const seciliIds = new Set(Array.isArray(islemIds) ? islemIds : []);
  const turBilgi = (D?.turler || []).find(t => t.id === tur) || {};
  const secili = (D?.islemler || []).filter(i => seciliIds.has(i.id) && i.turler?.includes(tur));
  const sonuc = [...(turBilgi.temelAlanlar || ['mudurluk', 'unvan', 'basvuran', 'sifat', 'tckn', 'telefon'])];

  // Kuruluşta sicil numarası henüz yoktur; karar bilgisi yalnız karar alınan işlemlerde sorulur
  if (!secili.some(i => i.yeniKayit || i.id === 'kurulus')) sonuc.push('mersis', 'sicilNo');
  if (secili.some(i => i.karar?.[tur] || i.yonMetni)) sonuc.push('kararTarihi', 'kararNo');

  let gkVar = false;
  for (const id of seciliIds) {
    const islem = (D?.islemler || []).find(i => i.id === id);
    if (islem && islem.turler && islem.turler.includes(tur) && Array.isArray(islem.alanlar)) {
      sonuc.push(...islem.alanlar, ...(islem.turAlanlar?.[tur] || []));
    }
    if (islem && islem.karar?.[tur] === 'gk') gkVar = true;
  }
  if (gkVar) sonuc.push('toplantiBaskani', 'gkTarihi', 'ortaklar', 'sermaye');

  return [...new Set(sonuc)];
}

// Alanın türe göre etiketi ve örneği (ör. şahıs işletmesinde "İşletme sahibi")
function alanBilgi(D, id, tur) {
  const a = D?.alanlar?.[id] || {};
  return { ...a, etiket: a.turEtiket?.[tur] || a.etiket || id, ornek: a.turOrnek?.[tur] || a.ornek || '' };
}

// Seçili işlemlerin 2026 vb. harç tablosuna göre yaklaşık maliyeti. Tutarlar kuruş; işlem başına ayrı hesaplanır.
function maliyet(D, tur, islemler, v, bugun = new Date()) {
  const h = D?.sabitler?.harclar;
  const o = D?.sabitler?.odaUcretleri;
  if (!h || !o) return null;
  const tarife = tur === 'sahis' ? h.gercek : h.sirket;
  const AD = { tescil: 'Tescil harcı', temsilci: 'Temsilci tescil harcı (1 kişi)', degisiklik: 'Değişiklik tescil harcı', silme: 'Kayıt silme harcı' };
  const satirlar = [];
  const notlar = [];
  let hizmet = 0;
  let sahisIlan = false;
  const esZamanli = islemler.some(i => i.id === 'sermaye') && islemler.some(i => i.id === 'azaltim');
  for (const i of islemler) {
    const l = Array.isArray(i.maliyet) ? i.maliyet : (i.maliyet?.[tur] || []);
    for (const m of l) {
      if (m && m.not) { notlar.push(m.not); continue; }
      const [kalem, ozelAd] = String(m).split('|');
      if (tarife[kalem]) satirlar.push({ islem: i.ad, ad: ozelAd || AD[kalem], tutar: tarife[kalem], tur: 'harc' });
      else if (kalem === 'istisna') satirlar.push({ islem: i.ad, ad: 'Ticaret sicili harcı: istisna', tutar: 0, tur: 'harc', dayanak: h.istisna });
      else if (kalem === 'hizmet') hizmet = Math.max(hizmet, o.hizmet);
      else if (kalem === 'hizmetYapi') hizmet = Math.max(hizmet, o.hizmetYapi);
      else if (kalem === 'sahisIlan') sahisIlan = true;
      else if (kalem.startsWith('rekabet')) {
        const oran = D.sabitler.rekabetPayiOrani;
        const matrah = esZamanli ? NaN : sayiParseTr(kalem.endsWith('artis') ? v.artis : v.sermaye);
        satirlar.push({ islem: i.ad, ad: `Rekabet Kurumu payı (${oran.metin})`, tutar: isNaN(matrah) ? null : Math.round(matrah * 100 * oran.oran), tur: 'pay', dayanak: oran.dayanak });
      }
    }
  }
  if (islemler.length > 1) notlar.push('Birden çok işlemde harç her işlem için ayrı yazıldı; tek kararla yapılan değişikliklerde müdürlük daha az harç alabilir.');
  const iso = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}-${String(bugun.getDate()).padStart(2, '0')}`;
  const gecerli = iso >= h.baslangic && iso <= h.bitis;
  return {
    satirlar, notlar, gecerli, yil: h.bitis.slice(0, 4), dayanak: h.dayanak, sonrakiYil: h.sonrakiYil,
    toplam: satirlar.reduce((t, s) => t + (s.tutar || 0), 0),
    tasdikname: tarife.tasdikname,
    oda: { ad: o.oda, not: o.not, hizmet, ilanKelime: o.ilanKelime, sahisIlan: sahisIlan ? o.sahisKurulusIlani : 0 }
  };
}

// Kuruşu "1.234,50 TL" biçiminde yazar
function tl(kurus) {
  return (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
}

// Türkçe sayı formatını ("1.250.000,50") sayıya çevirir
function sayiParseTr(val) {
  if (!val) return NaN;
  const temiz = String(val).trim().replace(/\./g, '').replace(',', '.');
  const num = parseFloat(temiz);
  return Number.isFinite(num) ? num : NaN;
}

// Tarih boşsa günün tarihini GG.AA.YYYY formatında verir
function bugunTr() {
  const d = new Date();
  const g = String(d.getDate()).padStart(2, '0');
  const a = String(d.getMonth() + 1).padStart(2, '0');
  return `${g}.${a}.${d.getFullYear()}`;
}

// "id" işlemi, kabul edilmiş işlemlerle birlikte seçilebilir mi? Değilse gerekçeyi döndürür.
function cakisma(D, kabul, id) {
  const u = D?.uyum || {};
  const tek = u.tek || {};
  for (const k of kabul) if (k !== id && tek[k]) return tek[k];
  if (tek[id] && kabul.some(k => k !== id)) return tek[id];
  for (const d of (u.dislar || [])) {
    if (d.islemler.includes(id) && d.islemler.some(x => x !== id && kabul.includes(x))) return d.neden;
  }
  return null;
}

// Seçili olmayan ve şu an seçilemeyen her işlem için gerekçe: { islemId: "neden" }
function uyumsuzlar(D, tur, seciliIds = []) {
  const secili = Array.isArray(seciliIds) ? seciliIds : [];
  const sonuc = {};
  for (const i of (D?.islemler || [])) {
    if (!i.turler || !i.turler.includes(tur) || secili.includes(i.id)) continue;
    const neden = cakisma(D, secili, i.id);
    if (neden) sonuc[i.id] = neden;
  }
  return sonuc;
}

// Seçimi kurallara göre sırayla ele (ilk seçilen kalır): { ids, uyari }
function secimiDuzelt(D, tur, ids = []) {
  const kabul = [];
  const uyari = [];
  for (const id of ids) {
    const i = (D?.islemler || []).find(x => x.id === id);
    if (!i || !i.turler || !i.turler.includes(tur) || kabul.includes(id)) continue;
    const neden = cakisma(D, kabul, id);
    if (neden) uyari.push(`"${i.ad}" işlemi seçimden çıkarıldı: ${neden}`);
    else kabul.push(id);
  }
  return { ids: kabul, uyari };
}

// Seçili işlemlerle devreye giren "birlikte" kombinasyonları
function birlikteler(D, seciliIds = []) {
  return (D?.uyum?.birlikte || []).filter(c => c.islemler.every(x => seciliIds.includes(x)));
}

// Evrak, karar ve dilekçe şablonlarını doldurur ve süreci hazırlar
// imzacilar: [{ ad, tckn, sifat }] belgeleri imzalayanlar (firma kartından); verilmezse alanlar.basvuran kullanılır
// kararImzacilar: müdürler / yönetim kurulu kararında yazılacak kişiler (verilmezse imzacilar)
function olustur(D, { tur, islemler, alanlar = {}, tarih, imzacilar = null, kararImzacilar = null }) {
  const eksikSet = new Set();
  const turBilgi = (D?.turler || []).find(t => t.id === tur) || {};

  // Seçili işlem nesnelerini belirle; kuruluş varsa tek başına çalışır
  const istenen = (Array.isArray(islemler) ? islemler : [])
    .map(x => (typeof x === 'string' ? (D?.islemler || []).find(i => i.id === x) : x))
    .filter(i => i && i.turler && i.turler.includes(tur));
  const duzel = secimiDuzelt(D, tur, istenen.map(i => i.id));
  const uyari = duzel.uyari;
  for (const x of Array.isArray(islemler) ? islemler : []) {
    const id = typeof x === 'string' ? x : x?.id;
    if (!istenen.some(i => i.id === id)) uyari.push(`"${id}" işlemi bu işletme türünde yok, dikkate alınmadı.`);
  }
  const seciliIslemler = duzel.ids.map(id => istenen.find(i => i.id === id));
  const seciliIds = new Set(seciliIslemler.map(i => i.id));
  const kombinasyonlar = birlikteler(D, [...seciliIds]);
  const kombiIds = new Set(kombinasyonlar.flatMap(c => c.islemler));

  // Alan değerlerini kopyala ve kırp
  const v = {};
  for (const [k, val] of Object.entries(alanlar)) {
    v[k] = typeof val === 'string' ? val.trim() : val;
  }

  if (imzacilar) {
    Object.assign(v, imzaDegerleri(imzacilar));
    if (tur === 'sahis') v.sahisSifat = v.sifat || v.sahisSifat;
  }
  const kararKisileri = kararImzacilar?.length ? kararImzacilar : imzacilar;

  // AŞ yönetim kurulu kararında katılanlar ve imza yerleri; kart yoksa elle doldurulacak boşluk kalır
  const nokta = '........................';
  v.yonKatilanlar = kararKisileri?.length ? kararKisileri.map(k => k.ad).join(', ') : nokta;
  v.yonImzalar = kararKisileri?.length
    ? kararKisileri.map(k => [k.ad, k.sifat, 'İmza'].filter(Boolean).join('\n')).join('\n\n')
    : [nokta, nokta, nokta].join('   ');

  // Boş bırakılan alanlarda varsayılan değer
  for (const id of gerekliAlanlar(D, tur, [...seciliIds])) {
    const vs = D?.alanlar?.[id]?.varsayilan;
    if (vs && !v[id]) v[id] = vs;
  }

  // Hesaplanan alanlar
  v.tarih = tarih || v.tarih || bugunTr();
  v.turAd = (turBilgi.ad || '').toLowerCase();
  v.unvanSon = (seciliIds.has('unvan') && v.yeniUnvan) ? v.yeniUnvan : (v.unvan || '');
  v.adresSon = ((seciliIds.has('adres') || seciliIds.has('merkez')) && v.yeniAdres) ? v.yeniAdres : (v.adres || '');
  v.sermayeSon = ((seciliIds.has('sermaye') || seciliIds.has('azaltim')) && v.yeniSermaye) ? v.yeniSermaye : (v.sermaye || '');
  v.faaliyetSon = (seciliIds.has('faaliyet') && v.yeniFaaliyet) ? v.yeniFaaliyet : (v.faaliyet || '');
  v.naceSon = (seciliIds.has('faaliyet') && v.yeniNace) ? v.yeniNace : (v.nace || '');
  v.gkTarihiSon = v.gkTarihi || v.kararTarihi || '';
  // İşlemin tescilden sonraki değerleri (ör. { adresSon: 'yeniAdres' })
  for (const i of seciliIslemler) {
    for (const [hedef, kaynak] of Object.entries(i.son || {})) if (v[kaynak]) v[hedef] = v[kaynak];
  }
  if (tur === 'sahis') v.sifat = v.sahisSifat || 'İşletme sahibi';
  v.sermayeSatiri = v.sermayeSon ? `${v.sermayeSon} TL` : 'tahsis edilmemiştir';
  v.mirascilarSatir = (v.mirascilar || '').split('\n').map(s => s.trim()).filter(Boolean).join('; ');
  v.yeniTurAd = tur === 'ltd' ? 'anonim şirket' : 'limited şirket';
  // Tasfiye halinde genel kurulu tasfiye memuru çağırır (TTK md. 535/2)
  const tasfiyeKarari = seciliIslemler.some(i => i.cagri === 'tasfiye');

  const eskiS = sayiParseTr(v.sermaye);
  const yeniS = sayiParseTr(v.yeniSermaye);
  if (!isNaN(eskiS) && !isNaN(yeniS) && yeniS > eskiS) {
    v.artis = (yeniS - eskiS).toLocaleString('tr-TR');
  }

  const ortakSatirlar = (v.ortaklar || '').split('\n').map(s => s.trim()).filter(Boolean);
  const ortakAdlari = ortakSatirlar.map(s => s.split(/\s*[-–]\s*/)[0].trim()).filter(Boolean);
  v.ortakAdlari = ortakAdlari.join(', ');
  v.ortakImzalari = ortakAdlari.map(ad => `${ad}\nİmza`).join('\n\n');

  // Olağan genel kurul: toplantı türü, dönemler, ibra edilenler
  const olaganVar = seciliIds.has('olagan');
  const norm = x => String(x || '').trim().toLocaleLowerCase('tr');
  v.toplantiTuru = olaganVar ? 'olağan' : 'olağanüstü';
  v.TOPLANTI_TURU = olaganVar ? 'OLAĞAN' : 'OLAĞANÜSTÜ';
  let donemListe = [];
  if (olaganVar) {
    donemListe = String(v.donemler || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!donemListe.length) eksikSet.add('donemler');
    if (!v.karZarar) v.karZarar = D?.alanlar?.karZarar?.varsayilan || '';
    if (!v.denetimRaporu) v.denetimRaporu = D?.alanlar?.denetimRaporu?.varsayilan || 'hayır';
    v.ibraEdilenlerSon = v.ibraEdilenler || v.basvuran || '';
    const buyukDonem = (donemListe.length ? donemListe.join(', ') : '..........').toLocaleUpperCase('tr');
    v.donemBaslik = ` (${buyukDonem} FAALİYET DÖNEM${donemListe.length > 1 ? 'LERİ' : 'İ'})`;
  } else {
    v.donemBaslik = '';
  }
  const denetimli = norm(v.denetimRaporu) === 'evet';
  const ibraAdlari = String(v.ibraEdilenlerSon || '').split(',').map(norm).filter(Boolean);
  const ibraOrtak = ibraAdlari.some(a => ortakAdlari.some(o => norm(o) === a));
  v.ibraOyNotu = ibraOrtak ? ' (ibra edilen ortak kendi ibrasında oy kullanmamıştır)' : '';

  // Hazır bulunanlar listesi satırları ve temsil edilen sermaye
  const trSayi = n => n.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  let toplamPay = 0;
  let payTamam = ortakSatirlar.length > 0;
  const hazirunSatirlari = ['Sıra | Ortağın adı soyadı | T.C. kimlik no | Pay tutarı (TL) | Katılım şekli | İmza'];
  ortakSatirlar.forEach((satir, idx) => {
    const p = satir.split(/\s*[-–]\s*/).map(x => x.trim());
    const pay = sayiParseTr(p[2]);
    if (isNaN(pay)) payTamam = false; else toplamPay += pay;
    hazirunSatirlari.push(`${idx + 1} | ${p[0] || '..........'} | ${p[1] || '..........'} | ${p[2] || '..........'} | Asaleten | ........`);
  });
  if (ortakSatirlar.length) v.hazirunSatirlari = hazirunSatirlari.join('\n');
  v.temsilEdilen = payTamam ? trSayi(toplamPay) : '';

  if (!v.mudurluk && D?.alanlar?.mudurluk?.varsayilan) {
    v.mudurluk = D.alanlar.mudurluk.varsayilan;
  }

  // Belgeler listesi ve ilişkilendirilmiş işlemler
  const belgeMap = new Map();
  const belgeEkle = (bId, adi) => {
    if (!belgeMap.has(bId)) {
      const b = D?.belgeler?.[bId] || {};
      belgeMap.set(bId, { id: bId, ...b, ad: b.turAd?.[tur] || b.ad, islemler: [] });
    }
    belgeMap.get(bId).islemler.push(adi);
  };
  for (const islem of seciliIslemler) {
    for (const bId of (islem.belgeler?.[tur] || [])) belgeEkle(bId, islem.ad);
  }
  for (const c of kombinasyonlar) {
    for (const bId of (c.belgeler?.[tur] || [])) belgeEkle(bId, c.ad);
    for (const bId of (c.cikar || [])) belgeMap.delete(bId);
  }
  if (olaganVar && !denetimli) belgeMap.delete('denetim_raporu');
  // Kuruluş, pay devri, sermaye artırımı ve tür değişikliğinde harç alınmaz, yalnız ilan ücreti ödenir
  const tescilli = seciliIslemler.filter(i => !i.tescilYok?.includes(tur));
  const istisna = (i) => (Array.isArray(i.maliyet) ? i.maliyet : i.maliyet?.[tur] || []).includes('istisna');
  if (belgeMap.has('harc') && tescilli.every(istisna)) {
    Object.assign(belgeMap.get('harc'), { ad: 'İlan (TTSG) ücretinin ödenmesi', dayanak: 'TSY md. 31; 492 s. Harçlar Kanunu md. 123/3', neden: 'İşlem harçtan müstesnadır; ilan ve oda hizmet ücreti ödenir.' });
  }
  if (belgeMap.has('yon_karar')) {
    const gkGerek = seciliIslemler.some(i => i.karar?.[tur] === 'gk');
    belgeMap.get('yon_karar').ad = `${tur === 'as' ? 'Yönetim kurulu kararı' : 'Müdürler kurulu kararı (tek müdür varsa müdür kararı)'}${gkGerek ? ' — genel kurulun toplantıya çağrılması ve gündem dahil' : ''}, noter onaylı`;
  }
  const belgeler = Array.from(belgeMap.values())
    .map((b, i) => ({ b, i }))
    .sort((x, y) => ((x.b.sira ?? 90) - (y.b.sira ?? 90)) || (x.i - y.i))
    .map(x => x.b);
  const belgeSet = new Set(belgeMap.keys());

  // Şablon ve işlem metin yardımcısı
  const metinAl = m => (m && typeof m === 'object' ? m[tur] : m) || '';

  // Karar maddelerini toplama
  const gkRaw = [];
  const gkGundem = [];
  const gkOy = [];
  const OY = 'oybirliğiyle karar verildi';
  const kombiYapildi = new Set();
  const olaganIslem = seciliIslemler.find(i => i.id === 'olagan');
  if (olaganIslem) {
    for (const d of (donemListe.length ? donemListe : ['..........'])) {
      const vd = { ...v, donem: d };
      for (const m of (olaganIslem.donemMaddeleri || [])) {
        if (m.kosul === 'denetim' && !denetimli) continue;
        gkRaw.push(doldur(metinAl(m.kararMetni), vd, eksikSet));
        gkGundem.push(doldur(metinAl(m.gundem), vd, eksikSet));
        gkOy.push(m.ibra && ibraOrtak ? 'ibra edilen ortağın kendi ibrasında oyu kullanılmadan, katılanların oybirliğiyle karar verildi' : OY);
      }
    }
  }
  for (const islem of seciliIslemler) {
    if (islem.id === 'olagan' || islem.karar?.[tur] !== 'gk') continue;
    const c = kombinasyonlar.find(k => k.islemler.includes(islem.id));
    if (c) {
      if (kombiYapildi.has(c)) continue;
      kombiYapildi.add(c);
      const raw = metinAl(c.kararMetni);
      if (raw) { gkRaw.push(doldur(raw, v, eksikSet)); gkOy.push(OY); }
      gkGundem.push(doldur(c.gundem || c.ad, v, eksikSet));
      continue;
    }
    const raw = metinAl(islem.kararMetni);
    if (raw) {
      gkRaw.push(doldur(raw, v, eksikSet));
      gkOy.push(OY);
      gkGundem.push(doldur(metinAl(islem.gundem) || islem.ad, v, eksikSet));
    }
  }
  const HARF = 'abcçdefgğhıijklmnoöprsştuüvyz';
  const harf = i => (i < HARF.length ? HARF[i] : HARF[Math.floor(i / HARF.length) - 1] + HARF[i % HARF.length]);
  v.gundemListesi = gkGundem.length
    ? ['Açılış ve toplantı başkanının seçimi', ...gkGundem, 'Dilek ve temenniler'].map((g, i) => `   ${harf(i)}) ${g}`).join('\n')
    : '';
  v.tutanakMaddeleri = gkRaw.map((m, i) => `${i + 2}. Gündemin (${harf(i + 1)}) bendi gereğince; ${m.trim().replace(/,\s*$/, '')}${gkOy[i] && gkOy[i] !== OY ? ', ' : ' '}${gkOy[i] || OY}.`).join('\n');
  v.sonGundemNo = String(gkRaw.length + 2);

  const yonRaw = [];
  for (const islem of seciliIslemler) {
    if (islem.karar?.[tur] === 'yon') {
      const raw = metinAl(islem.kararMetni);
      if (raw) yonRaw.push(doldur(raw, v, eksikSet));
    }
    if (islem.yonMetni) {
      const ym = metinAl(islem.yonMetni);
      if (ym) yonRaw.push(doldur(ym, v, eksikSet));
    }
  }

  // Genel kurulun toplantıya çağrılması: yönetim kararının son maddesi
  if (gkRaw.length) {
    const cagri = metinAl(D?.sablonlar?.yon_karar?.cagri);
    if (cagri) yonRaw.push(doldur(cagri, v, eksikSet));
  }

  const maddeBicimlendir = liste =>
    liste.map((m, idx) => {
      let t = m.trim();
      if (idx === liste.length - 1) {
        // çağrı maddesi gündem listesiyle biter: kapanış cümlesi listeden önce gelir
        t = t.includes(':\n')
          ? t.replace(':\n', ' karar verilmiştir:\n')
          : t.replace(/,\s*$/, '') + ' karar verilmiştir.';
      }
      return `${idx + 1}. ${t}`;
    }).join('\n');

  const gkMetin = maddeBicimlendir(gkRaw);
  const yonMetin = maddeBicimlendir(yonRaw);

  // Dilekçe kararlar özeti
  const gruplar = [];
  const kt = v.kararTarihi || '..........';
  const gt = v.gkTarihiSon || '..........';
  const yonAd = tasfiyeKarari ? 'tasfiye memuru' : turBilgi?.yon;
  if (gkRaw.length && turBilgi?.gk) gruplar.push({ t: gt, ad: `${turBilgi.gk} kararı` });
  if (yonRaw.length && yonAd) gruplar.push({ t: kt, ad: `${yonAd} kararı` });
  if (gruplar.length) {
    if (!v.kararTarihi) eksikSet.add('kararTarihi');
    // Tarihler aynıysa bir kez yazılır
    v.kararlar = gruplar.length === 2 && gruplar[0].t === gruplar[1].t
      ? `${gt} tarihli ${gruplar[0].ad} ve ${gruplar[1].ad}`
      : gruplar.map(g => `${g.t} tarihli ${g.ad}`).join(' ve ');
    v.kararCumlesi = `şirketimizin ${v.kararlar} ile aşağıdaki hususlar karara bağlanmıştır:`;
  } else {
    v.kararlar = 'başvurusu';
    v.kararCumlesi = 'şirketimizle ilgili tescil edilecek hususlar aşağıdadır:';
  }

  // İşlem listesi ve ekler
  v.islemListesi = tescilli.map((islem, idx) => {
    const raw = metinAl(islem.kararMetni) || metinAl(islem.talepMetni);
    if (raw) {
      const dolu = doldur(raw, v, eksikSet).trim().replace(/,\s*$/, '');
      return `${idx + 1}. ${islem.ad}: ${dolu}`;
    }
    return `${idx + 1}. ${islem.ad}`;
  }).join('\n');

  v.ekler = belgeler
    .filter(b => b.id !== 'harc' && b.id !== 'dilekce')
    .map((b, idx) => `${idx + 1}. ${b.ad}${b.kosul ? ' (varsa)' : ''}`)
    .join('\n');

  // Tadil maddeleri
  const tadiller = [];
  for (const islem of seciliIslemler) {
    if (islem.tadil) {
      const baslik = islem.tadil.baslik;
      const yeniMetin = doldur(islem.tadil.yeni, v, eksikSet);
      tadiller.push(`ESKİ ŞEKİL\n${baslik}:\n(mevcut sözleşme maddesi buraya yazılacak)\n\nYENİ ŞEKİL\n${baslik}:\n${yeniMetin}`);
    }
  }
  v.tadilMaddeleri = tadiller.join('\n\n---\n\n');
  v.islemAdlari = seciliIslemler.map(i => i.ad).join(', ');

  // Müşteri istek ve evrak listeleri
  const reqAlanlar = gerekliAlanlar(D, tur, seciliIslemler.map(i => i.id));
  const musteriItems = [];
  for (const b of belgeler) {
    if (b.kaynak === 'musteri') {
      musteriItems.push(`[ ] ${b.ad}${b.kosul ? ` — ${b.kosul}` : ''}`);
    }
  }
  const istege = new Set(turBilgi.istege || []);
  for (const aId of reqAlanlar) {
    if (istege.has(aId) || D?.alanlar?.[aId]?.varsayilan) continue;
    if (v[aId] === undefined || v[aId] === null || v[aId] === '') {
      musteriItems.push(`[ ] Bilgi: ${alanBilgi(D, aId, tur).etiket}`);
    }
  }
  v.musteriListesi = musteriItems.length ? musteriItems.join('\n') : '- yok';

  const hazirlaItems = belgeler
    .filter(b => b.kaynak === 'hazirla' || b.kaynak === 'smmm')
    .map(b => `- ${b.ad}`);
  v.hazirlaListesi = hazirlaItems.length ? hazirlaItems.join('\n') : '- yok';

  const disItems = belgeler
    .filter(b => ['noter', 'banka', 'mudurluk'].includes(b.kaynak))
    .map(b => `- ${b.ad} (${D?.kaynaklar?.[b.kaynak] || b.kaynak})`);
  v.disListesi = disItems.length ? disItems.join('\n') : '- yok';

  // Şablonların oluşturulması
  const sablonlar = [];
  const sablonEkle = (sId, yerelDegerler = {}, ozelAd = null) => {
    const s = D?.sablonlar?.[sId];
    if (!s) return;
    const kisiler = sId === 'yon_karar' ? kararKisileri : imzacilar;
    const raw = imzaCogalt(metinAl(s.metin), kisiler);
    const metin = doldur(raw, { ...v, ...(kisiler ? imzaDegerleri(kisiler) : {}), ...yerelDegerler }, eksikSet);
    sablonlar.push({ id: sId, ad: ozelAd || s.ad, metin });
  };

  const ozelDilekce = seciliIslemler.find(i => i.dilekceSablon)?.dilekceSablon;
  if (!belgeMap.has('dilekce')) { /* sicile başvuru yok (ör. AŞ pay devri) */ }
  else if (seciliIds.has('kurulus')) sablonEkle('dilekce_kurulus', {}, 'Kuruluş tescil dilekçesi');
  else if (ozelDilekce) sablonEkle(ozelDilekce);
  else sablonEkle(turBilgi.dilekce || 'dilekce', {}, 'Tescil dilekçesi — ' + tescilli.map(i => i.ad).join(' + '));
  if (yonRaw.length) sablonEkle(tasfiyeKarari ? 'tasfiye_karar' : 'yon_karar', { maddeler: yonMetin });
  if (gkRaw.length) sablonEkle('gk_karar', { maddeler: gkMetin });
  if (gkRaw.length && belgeSet.has('hazirun')) sablonEkle('hazirun');
  if (olaganVar && belgeSet.has('faaliyet_raporu')) sablonEkle('faaliyet_raporu');
  if (tadiller.length) sablonEkle('tadil');
  if (belgeSet.has('taahhutname')) sablonEkle('taahhutname');
  if (belgeSet.has('devir_sozlesmesi')) sablonEkle('devir_sozlesmesi');

  if (belgeSet.has('gorev_kabul') || belgeSet.has('tasfiye_kabul')) {
    let kisiler;
    if (seciliIds.has('tasfiye')) {
      kisiler = [{ kisi: v.tasfiyeMemuru, gorev: 'tasfiye memurluğu', gorevSure: 'tasfiye süresince' }];
    } else {
      const gorev = tur === 'ltd' ? 'şirket müdürlüğü' : 'yönetim kurulu üyeliği';
      kisiler = [];
      const gecici = seciliIds.has('gecici_uye');
      if (seciliIds.has('mudur') || gecici || !seciliIds.has('mudur_ekle')) {
        kisiler.push(v.yeniMudur
          ? { kisi: v.yeniMudur, kisiTckn: v.yeniMudurTckn, kisiAdres: v.yeniMudurAdres, gorev,
            ...(gecici ? { gorevSure: 'ilk genel kurula kadar geçici olarak' } : {}) }
          : {});
      }
      if (seciliIds.has('mudur_ekle')) {
        kisiler.push({ kisi: v.ekMudur, kisiTckn: v.ekMudurTckn, kisiAdres: v.ekMudurAdres, gorev });
      }
    }
    const sBase = D?.sablonlar?.gorev_kabul;
    for (const p of kisiler) {
      sablonEkle('gorev_kabul', p, p.kisi && sBase ? `${sBase.ad} – ${p.kisi}` : sBase?.ad);
    }
  }

  if (belgeSet.has('sgk_beyan')) {
    let kisiler;
    if (seciliIds.has('kurulus')) {
      kisiler = ortakSatirlar.map(s => {
        const p = s.split(/\s*[-–]\s*/);
        return { kisi: p[0]?.trim() || '', kisiTckn: p[1]?.trim() || '' };
      }).filter(p => p.kisi || p.kisiTckn);
      if (!kisiler.length) kisiler = [{}];
    } else {
      kisiler = [];
      if (seciliIds.has('pay')) kisiler.push({ kisi: v.devralan, kisiTckn: v.devralanTckn });
      if (seciliIds.has('miras')) {
        for (const s of (v.mirascilar || '').split('\n').map(x => x.trim()).filter(Boolean)) {
          const p = s.split(/\s*[-–]\s*/);
          kisiler.push({ kisi: p[0], kisiTckn: p[1] });
        }
      }
      if (seciliIds.has('mudur') || seciliIds.has('gecici_uye')) kisiler.push({ kisi: v.yeniMudur, kisiTckn: v.yeniMudurTckn });
      if (seciliIds.has('mudur_ekle')) kisiler.push({ kisi: v.ekMudur, kisiTckn: v.ekMudurTckn });
      if (!kisiler.length) kisiler = [{}];
    }
    const sBase = D?.sablonlar?.sgk_beyan;
    for (const p of kisiler) {
      sablonEkle('sgk_beyan', p, p.kisi && sBase ? `${sBase.ad} – ${p.kisi}` : sBase?.ad);
    }
  }

  // Belgeye bağlı diğer örnek metinler: yeni belge eklemek için motoru değiştirmek gerekmez
  const islenen = new Set(['dilekce', 'yon_karar', 'gk_karar', 'hazirun', 'faaliyet_raporu', 'tadil', 'taahhutname',
    'devir_sozlesmesi', 'gorev_kabul', 'sgk_beyan', 'tasfiye_karar']);
  for (const b of belgeler) {
    if (!b.sablon || islenen.has(b.sablon)) continue;
    if (b.sablonKosul && !norm(v[b.sablonKosul.alan]).includes(b.sablonKosul.icerir)) continue;
    islenen.add(b.sablon);
    sablonEkle(b.sablon);
  }

  sablonEkle('istek_listesi');

  // İşlem notları
  const adlar = ids => ids.filter(id => belgeMap.has(id)).map(id => belgeMap.get(id).ad);
  const notlar = seciliIslemler.map(i => ({
    islem: i.ad,
    sure: i.sure?.[tur],
    dayanak: i.dayanak?.[tur],
    notlar: (i.notlar && i.notlar[tur]) || [],
    belgeler: adlar(i.belgeler?.[tur] || [])
  }));
  for (const c of kombinasyonlar) {
    notlar.push({
      islem: c.ad,
      sure: '',
      dayanak: c.dayanak?.[tur] || '',
      notlar: [c.aciklama],
      belgeler: adlar(c.belgeler?.[tur] || [])
    });
  }

  // Eksik listesi (manuel girilemeyen hesaplanmış alanları hariç tut, artis hariç)
  const hesaplananAlanlar = new Set([
    'turAd', 'unvanSon', 'adresSon', 'sermayeSon', 'faaliyetSon', 'naceSon',
    'ortakAdlari', 'ortakImzalari', 'kararlar', 'islemListesi', 'ekler',
    'tadilMaddeleri', 'islemAdlari', 'musteriListesi', 'hazirlaListesi',
    'disListesi', 'maddeler', 'kisi', 'kisiTckn', 'kisiAdres', 'gorev',
    'toplantiTuru', 'TOPLANTI_TURU', 'donemBaslik', 'ibraOyNotu', 'ibraEdilenlerSon', 'donem',
    'gundemListesi', 'tutanakMaddeleri', 'sonGundemNo', 'hazirunSatirlari', 'temsilEdilen',
    'kararCumlesi', 'sermayeSatiri', 'mirascilarSatir', 'yeniTurAd', ...(turBilgi.istege || [])
  ]);
  for (const k of [...eksikSet]) if (/#\d+$/.test(k)) { eksikSet.delete(k); eksikSet.add(k.replace(/#\d+$/, '')); }
  if (eksikSet.has('gkTarihiSon')) eksikSet.add('gkTarihi');
  eksikSet.delete('gkTarihiSon');
  if (gkRaw.length && !v.sermayeSon) eksikSet.add('sermaye');
  if (gkRaw.length && !ortakSatirlar.length) eksikSet.add('ortaklar');
  const eksik = Array.from(eksikSet).filter(k => k === 'artis' || !hesaplananAlanlar.has(k));

  return { islemler: seciliIslemler, belgeler, sablonlar, notlar, eksik, uyari, kombinasyonlar, maliyet: maliyet(D, tur, seciliIslemler, v) };
}

// Global nesneye bağla (Browser & Node.js uyumlu)
globalThis.SirketEvrak = { gerekliAlanlar, alanBilgi, maliyet, tl, olustur, doldur, uyumsuzlar, secimiDuzelt, birlikteler };
})();
