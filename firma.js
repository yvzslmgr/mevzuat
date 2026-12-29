// Firma kartları: vergi levhası, sicil tasdiknamesi ve sicil gazetesi metninden bilgi okur,
// karta işlenecek önerileri çıkarır, kimin imzalayacağını (münferit / müşterek) belirler.
// Hem uygulamada (<script src="firma.js">) hem Node'da (scripts/firma, scripts/sirket/evrak.mjs) kullanılır.
(() => {
const TEMSIL = { munferit: 'Münferit (tek imza yeter)', musterek: 'Müşterek (hepsi birlikte)', yok: 'İmza yetkisi yok', '': 'Belirsiz – seçin' };
const GOREVLER = {
  ltd: ['Müdür', 'Müdürler Kurulu Başkanı', 'Ticari Temsilci', 'Tasfiye Memuru'],
  as: ['Yönetim Kurulu Başkanı', 'Yönetim Kurulu Başkan Vekili', 'Yönetim Kurulu Üyesi', 'Murahhas Müdür', 'Ticari Temsilci', 'Tasfiye Memuru'],
  sahis: ['İşletme sahibi', 'Ticari Temsilci']
};
const BELGE_TURLERI = { levha: 'Vergi levhası', tasdikname: 'Sicil tasdiknamesi', gazete: 'Sicil gazetesi', diger: 'Diğer belge' };
// Kartta tutulan alanlar; adları sirket.json → alanlar ile aynıdır (vergi dairesi ve no yalnız kartta)
const ALANLAR = {
  unvan: 'Ticaret unvanı', vergiDairesi: 'Vergi dairesi', vkn: 'Vergi kimlik no', mersis: 'MERSİS numarası', sicilNo: 'Ticaret sicil numarası',
  mudurluk: 'Ticaret sicili müdürlüğü', adres: 'Merkez adresi', sermaye: 'Sermaye, TL', nace: 'NACE kodu', faaliyet: 'Faaliyet konusu',
  acilisTarihi: 'İşe başlama tarihi', telefon: 'Telefon', ortaklar: 'Ortaklar (her satıra: Ad Soyad – T.C. No – pay tutarı TL)'
};

const buyuk = (s) => String(s ?? '').toLocaleUpperCase('tr');
const norm = (s) => buyuk(s).replace(/[^A-ZÇĞİÖŞÜ0-9]+/g, ' ').trim();
const tek = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const iso = (t) => { const m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(String(t || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const trTarih = (g, a, y) => `${String(g).padStart(2, '0')}.${String(a).padStart(2, '0')}.${y}`;

function tcknGecerli(s) {
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const tekler = d[0] + d[2] + d[4] + d[6] + d[8], ciftler = d[1] + d[3] + d[5] + d[7];
  return (((tekler * 7 - ciftler) % 10) + 10) % 10 === d[9] && d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

// ---------- imza ----------
const aktifler = (f) => (f?.yetkililer || []).filter((k) => k && tek(k.ad) && !k.ayrildi);
const sifat = (k) => (k.gorev === 'Müdür' ? 'Şirket Müdürü' : k.gorev || '');
const kisi = (k) => ({ ad: tek(k.ad), tckn: tek(k.tckn), sifat: sifat(k) });
// Müdürler kurulu / yönetim kurulu üyeleri (temsilci, tasfiye memuru ve üçüncü kişi murahhas müdür kurul üyesi değildir)
const kurul = (f) => aktifler(f).filter((k) => !/temsilci|tasfiye|murahhas müdür|işletme sahibi/i.test(k.gorev || ''));

// Kim imzalayacak? Tek münferit yetkili kendiliğinden yazılır; birden çoksa kullanıcı seçer;
// müşterek yetkililer bir bütündür, biri seçilince hepsi yazılır.
// secim: seçilen birimlerin anahtarları (kişi adı ya da "musterek")
function imza(f, secim = [], bugun = new Date()) {
  const uyari = [];
  const a = aktifler(f).map((k) => ({ ...k }));
  if (a.length === 1 && !a[0].temsil && !a[0].celiskili) {
    a[0].temsil = 'munferit';
    uyari.push(`${tek(a[0].ad)} için temsil şekli yazılı değil; tek yetkili olduğu için münferit sayıldı.`);
  }
  const mun = a.filter((k) => k.temsil === 'munferit');
  const mus = a.filter((k) => k.temsil === 'musterek');
  const belirsiz = a.filter((k) => !k.temsil);
  const birimler = mun.map((k) => ({ key: norm(k.ad), tur: 'munferit', kisiler: [k] }));
  if (mus.length) birimler.push({ key: 'musterek', tur: 'musterek', kisiler: mus });
  const kilit = birimler.length === 1 && !belirsiz.length;
  const istenen = new Set((secim || []).map((s) => (s === 'musterek' ? s : norm(s))));
  // Müşterek yetkililerden biri adıyla istenirse hepsi seçilir
  if (mus.some((k) => istenen.has(norm(k.ad)))) istenen.add('musterek');
  const secili = kilit ? birimler : birimler.filter((b) => istenen.has(b.key));
  const secilenler = secili.flatMap((b) => b.kisiler);

  if (!a.length) uyari.push('Kartta imzaya yetkili kimse yok. "Müdürler ve yetkililer" bölümüne ekleyin.');
  if (belirsiz.length) uyari.push(`Temsil şekli belirsiz: ${belirsiz.map((k) => tek(k.ad)).join(', ')}. Sicil gazetesine bakıp münferit ya da müşterek seçin.`);
  if (mus.length === 1) uyari.push(`${tek(mus[0].ad)} müşterek yetkili ama birlikte imzalayacağı kişi kartta yok; diğer yetkiliyi ekleyin.`);
  if (!secili.length && birimler.length) uyari.push('İmzalayacak kişi seçilmedi.');
  const gun = `${bugun.getFullYear()}-${String(bugun.getMonth() + 1).padStart(2, '0')}-${String(bugun.getDate()).padStart(2, '0')}`;
  for (const k of secilenler) if (iso(k.bitis) && iso(k.bitis) < gun) uyari.push(`${tek(k.ad)} için görev süresi ${k.bitis} tarihinde dolmuş görünüyor.`);
  return { birimler: birimler.map((b) => ({ ...b, secili: secili.includes(b) })), kilit, kisiler: secilenler.map(kisi), uyari };
}

// Müdürler / yönetim kurulu kararı çoğunluk ister (TTK md. 624/3, 390/1). Yetmiyorsa uyarı metni döner.
function kararUyari(f, kisiler) {
  const uyeler = kurul(f);
  if (uyeler.length < 2) return '';
  const adlar = new Set(kisiler.map((k) => norm(k.ad)));
  const imzalayan = uyeler.filter((k) => adlar.has(norm(k.ad)));
  const baskanVar = f.tur === 'ltd' && imzalayan.some((k) => /başkanı/i.test(k.gorev || ''));
  if (imzalayan.length * 2 > uyeler.length || (imzalayan.length * 2 === uyeler.length && baskanVar)) return '';
  return f.tur === 'as'
    ? `Yönetim kurulu, üye tam sayısının çoğunluğuyla toplanır (TTK md. 390/1): ${uyeler.length} üyeden yalnız ${imzalayan.length} kişi yazılı.`
    : `Müdürler çoğunlukla karar alır, eşitlikte başkanın oyu üstündür (TTK md. 624/3): ${uyeler.length} müdürden yalnız ${imzalayan.length} kişi yazılı.`;
}

// Karttan evrak formuna geçen değerler
function formDegerleri(f) {
  const v = {};
  for (const k of Object.keys(ALANLAR)) if (tek(f?.alanlar?.[k])) v[k] = f.alanlar[k];
  delete v.vkn; delete v.vergiDairesi;
  if (f?.tur === 'sahis') {
    const s = aktifler(f).find((k) => k.gorev === 'İşletme sahibi');
    if (s?.adres) v.yerlesim = s.adres;
  } else {
    const u = kurul(f).map((k) => tek(k.ad));
    if (u.length) v.ibraEdilenler = u.join(', ');
  }
  return v;
}

// ---------- belge okuma ----------
const AYLAR = ['OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN', 'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK'];
const ETIKET = {
  unvan: ['TİCARET ÜNVANI', 'TİCARET UNVANI', 'TİCARİ ÜNVANI', 'TİCARİ UNVANI', 'TİCARET UNVANI/ADI', 'FİRMA UNVANI', 'ŞİRKET UNVANI'],
  adSoyad: ['MÜKELLEFİN ADI SOYADI', 'ADI SOYADI'],
  adres: ['İŞ YERİ ADRESİ', 'İŞYERİ ADRESİ', 'MERKEZ ADRESİ', 'ŞİRKET MERKEZİ', 'ADRESİ', 'ADRES'],
  vergiDairesi: ['VERGİ DAİRESİ'],
  vkn: ['VERGİ KİMLİK NO', 'VERGİ NUMARASI', 'VERGİ NO'],
  tckn: ['TC KİMLİK NO', 'T.C. KİMLİK NO', 'T.C.KİMLİK NO'],
  faaliyetKodu: ['ANA FAALİYET KODU VE ADI', 'FAALİYET KODU VE ADI', 'ANA FAALİYET KODU'],
  faaliyet: ['GERÇEK FAALİYET KONUSU', 'FAALİYET KONUSU', 'İŞ KONUSU', 'MESLEK GRUBU'],
  acilisTarihi: ['İŞE BAŞLAMA TARİHİ'],
  mersis: ['MERSİS NUMARASI', 'MERSİS NO'],
  sicilNo: ['TİCARET SİCİL/DOSYA NO', 'TİCARET SİCİL NUMARASI', 'TİCARET SİCİL NO', 'TİCARET SİCİLİ NO', 'SİCİL NUMARASI', 'SİCİL NO'],
  sermaye: ['ÖDENMİŞ SERMAYE', 'SERMAYESİ', 'SERMAYE'],
  dur: ['İLAN SIRA NO', 'VERGİ TÜRÜ', 'TAKVİM YILI', 'BEYAN OLUNAN', 'TAHAKKUK', 'ONAY KODU', 'VERGİ LEVHASI', 'MÜKELLEFİN', 'YUKARIDA BİLGİLERİ', 'TESCİL EDİLEN', 'TESCİLE DELİL', 'TESCİL TARİHİ', 'KURULUŞ TARİHİ', 'ODA SİCİL', 'NACE', 'TELEFON', 'WEB ADRESİ', 'ESKİ ADRES', 'YENİ ADRES', 'ESKİ ÜNVAN', 'YENİ ÜNVAN', 'ESKİ UNVAN', 'YENİ UNVAN']
};
const TUM_ETIKETLER = Object.values(ETIKET).flat().sort((a, b) => b.length - a.length);
const HARF = /[A-ZÇĞİÖŞÜ0-9]/;
// Büyük harfe çevrilmiş satırda etiketi kelime sınırıyla arar
function etiketBul(b, e, from = 0) {
  for (let i = b.indexOf(e, from); i >= 0; i = b.indexOf(e, i + 1)) {
    if ((i === 0 || !HARF.test(b[i - 1])) && !(HARF.test(e.at(-1)) && HARF.test(b[i + e.length] || ''))) return i;
  }
  return -1;
}
const ilkEtiket = (b) => TUM_ETIKETLER.reduce((en, e) => { const i = etiketBul(b, e); return i >= 0 && (en < 0 || i < en) ? i : en; }, -1);
// "ETİKET : değer" ya da etiketin altındaki satır; aynı satırdaki sonraki etikette kesilir. cok: değer alt satıra taşabilir
function deger(satirlar, etiketler, cok = false) {
  for (const e of etiketler) {
    for (let i = 0; i < satirlar.length; i++) {
      const s = satirlar[i], j = etiketBul(buyuk(s), e);
      if (j < 0) continue;
      // "YENİ ADRES", "ESKİ UNVAN" gibi birleşik etiketlerin parçası sayılmasın
      if (/(ESKİ|YENİ|ÖNCEKİ|WEB)\s+$/.test(buyuk(s).slice(0, j)) && !/^(ESKİ|YENİ)/.test(e)) continue;
      const kes = (t) => { const k = ilkEtiket(buyuk(t)); return tek((k >= 0 ? t.slice(0, k) : t)).replace(/^[\s:.\-–/]+/, ''); };
      let d = kes(s.slice(j + e.length).replace(/^\s*(\([^)]*\))?\s*:?/, ''));
      let n = i + 1;
      while (!d && n < satirlar.length && n <= i + 2) { if (ilkEtiket(buyuk(satirlar[n])) === 0) break; d = kes(satirlar[n]); n += 1; }
      if (d && cok) for (let t = 0; t < 2 && n < satirlar.length; t++, n++) {
        if (/ŞİRKETİ\.?$/.test(buyuk(d)) || !satirlar[n].trim() || ilkEtiket(buyuk(satirlar[n])) >= 0) break;
        d = tek(`${d} ${satirlar[n]}`);
      }
      if (d) return d;
    }
  }
  return '';
}

function belgeTuru(m) {
  const b = buyuk(m);
  if (/VERGİ\s+LEVHASI/.test(b)) return 'levha';
  if (/TASDİKNAME/.test(b.slice(0, 800))) return 'tasdikname';
  if (/TİCARET\s+SİCİLİ\s+GAZETESİ/.test(b) || /TESCİL\s+EDİLDİĞİ\s+İLAN\s+OLUNUR/.test(b)) return 'gazete';
  return /TASDİKNAME/.test(b) ? 'tasdikname' : 'diger';
}

const naceBicim = (s) => { const r = String(s || '').replace(/\D/g, ''); return r.length === 6 ? r.replace(/(..)(..)(..)/, '$1.$2.$3') : ''; };
const GOREV_RE = /MÜDÜRLER KURULU BAŞKANI|YÖNETİM KURULU BAŞKAN(?:I)? (?:VEKİLİ|YARDIMCISI)|YÖNETİM KURULU BAŞKANI|YÖNETİM KURULU ÜYE(?:Sİ|LİĞİ)|TASFİYE MEMURU|TİCARİ TEMSİLCİ|MÜDÜR(?!LÜĞÜ)/;
function gorevAdi(b, tur) {
  const m = GOREV_RE.exec(b);
  if (!m) return '';
  if (/VEKİLİ|YARDIMCISI/.test(m[0])) return 'Yönetim Kurulu Başkan Vekili';
  if (/ÜYE/.test(m[0])) return 'Yönetim Kurulu Üyesi';
  if (m[0] === 'MÜDÜR') return tur === 'as' ? 'Murahhas Müdür' : 'Müdür';
  return [...GOREVLER.ltd, ...GOREVLER.as].find((g) => buyuk(g) === m[0]) || '';
}

// "… Kimlik No'lu … ikamet eden AD SOYAD … Müdür … Münferiden Temsile Yetkilidir" kalıpları
function kisileriOku(metin, tur) {
  const t = metin.replace(/-\s*\n\s*(?=[a-zçğıöşü])/g, '').replace(/\s+/g, ' ');
  const re = /([\d*]{11})?\s*(?:T\.?\s?C\.?\s*)?Kimlik\s+(?:No|Numara)(?:['’´`]?\s?(?:lu|su|lı|sı|ları))?/gi;
  const yer = [...t.matchAll(re)];
  const yetkililer = [], ortaklar = [];
  yer.forEach((m, i) => {
    const parca = t.slice(m.index + m[0].length, yer[i + 1]?.index ?? t.length).slice(0, 900);
    const ik = /ikamet eden[,;]?\s*/i.exec(parca);
    const kalan = (ik ? parca.slice(ik.index + ik[0].length) : parca).replace(/^[\s,;:]+/, '').replace(/^\d{11}[\s,;:]+/, '');
    const ad = /^[A-ZÇĞİÖŞÜ]{2,}(?:(?:\s+|-)[A-ZÇĞİÖŞÜ]{2,}){1,5}(?![a-zçğıöşü])/.exec(kalan)?.[0];
    if (!ad) return;
    const b = buyuk(kalan.slice(ad.length));
    const no = (m[1] || /^[\s:]*(\d{11})/.exec(parca)?.[1] || '');
    const tckn = tcknGecerli(no) ? no : '';
    const gorev = gorevAdi(b, tur);
    const mun = /MÜNFERİ[DT]/.test(b), mus = /MÜŞTEREK/.test(b);
    if (!gorev && !mun && !mus) {
      const pay = /([\d.]+(?:,\d{2})?)\s*(?:TL|TÜRK LİRASI)/.exec(b);
      if (pay && /PAY|SERMAYE/.test(b)) ortaklar.push({ ad, tckn, pay: pay[1].replace(/,00$/, '') });
      return;
    }
    const ayrildi = /SONA ER|İSTİFA|AZLED|AZLİ|GÖREVDEN ALIN|GÖREVİNDEN AYRIL|YETKİSİ İPTAL|YETKİLERİ İPTAL/.test(b);
    const bitis = /(\d{1,2})[./](\d{1,2})[./](\d{4})\s*TARİHİNE KADAR/.exec(b);
    yetkililer.push({
      ad, tckn, gorev, temsil: ayrildi || mun === mus ? '' : mun ? 'munferit' : 'musterek',
      ...(mun && mus && !ayrildi ? { celiskili: true } : {}),
      ...(bitis ? { bitis: trTarih(bitis[1], bitis[2], bitis[3]) } : {}), ...(ayrildi ? { ayrildi: true } : {})
    });
  });
  // "… müştereken temsile yetkilidirler": şekli ayrıca yazılmamış herkes için geçerli
  const toplu = /(MÜŞTEREK|MÜNFERİ)[^.]{0,120}YETKİLİDİRLER/.exec(buyuk(t));
  if (toplu) for (const k of yetkililer) if (!k.temsil && !k.ayrildi) k.temsil = toplu[1] === 'MÜŞTEREK' ? 'musterek' : 'munferit';
  return { yetkililer, ortaklar };
}

// Tür eki dışında unvanın tamamı aynı olmalı: "ABC İNŞAAT" ile "ABC İNŞAAT TURİZM" ayrı firmadır
const cekirdek = (s) => norm(s).replace(/ (?:LİMİTED ŞİRKETİ|LTD ŞTİ|LTD ŞİRKETİ|ANONİM ŞİRKETİ|A Ş|AŞ)$/, '').replace(/ (?:SAN|SANAYİ) VE (?:TİC|TİCARET)$/, ' SAN VE TİC');
const unvanAyni = (a, b) => !!norm(a) && cekirdek(a) === cekirdek(b);
const unvanUyar = (a, b) => { const x = norm(a), y = norm(b); return !!x && !!y && (x === y || x.startsWith(y) || y.startsWith(x)); };
// Gazete sayfasında birçok firmanın ilanı olur: müdürlük başlığından bölünür
function ilanlaraBol(metin) {
  const re = /(?:T\.?\s?C\.?\s*)?([A-ZÇĞİÖŞÜ]+(?:\s[A-ZÇĞİÖŞÜ]+)?)\s+TİCARET\s+SİCİLİ\s+MÜDÜRLÜĞÜ\s*['’´`]?\s*N?DEN/g;
  const yer = [...metin.matchAll(re)];
  return yer.map((m, i) => ({ mudurluk: `${tek(m[1]).replace(/^C\s+/, '')} TİCARET SİCİLİ MÜDÜRLÜĞÜ`, metin: metin.slice(m.index + m[0].length, yer[i + 1]?.index ?? metin.length) }));
}

// Belge metnini okur. akis: belgedeki yazı sırası, satir: aynı hizadaki yazılar yan yana (tablolu belgeler için)
function oku({ akis = '', satir = '' }, f = null) {
  const tur = belgeTuru(akis || satir);
  const r = { tur, tarih: '', sayi: '', ilanTuru: '', alanlar: {}, yetkililer: [], uyari: [] };
  const kart = f?.alanlar || {};
  let metin = tur === 'gazete' ? akis || satir : satir || akis;
  if (!tek(metin)) { r.okunamadi = true; r.uyari.push('Belgede okunabilir yazı yok (taranmış görüntü).'); return r; }

  if (tur === 'gazete') {
    const g = new RegExp(`(\\d{1,2})\\s+(${AYLAR.join('|')})\\s+(\\d{4})`).exec(buyuk(metin));
    if (g) r.tarih = trTarih(g[1], AYLAR.indexOf(g[2]) + 1, g[3]);
    r.sayi = /SAYI\s*:?\s*(\d{3,5})/.exec(buyuk(metin))?.[1] || '';
    const ilanlar = ilanlaraBol(metin);
    if (ilanlar.length) {
      const no = (i, e) => deger(i.metin.split('\n'), ETIKET[e]).replace(/\D/g, '');
      const unvani = (i) => deger(i.metin.split('\n'), ETIKET.unvan, true);
      const rakam = (s) => String(s || '').replace(/\D/g, '');
      let uyan = ilanlar.filter((i) => {
        if (rakam(kart.mersis) && no(i, 'mersis')) return no(i, 'mersis') === rakam(kart.mersis);
        return (rakam(kart.sicilNo) && no(i, 'sicilNo') === rakam(kart.sicilNo) && (!kart.mudurluk || norm(kart.mudurluk) === norm(i.mudurluk)))
          || (kart.unvan && unvanAyni(unvani(i), kart.unvan));
      });
      // Kart boşken yalnız firma adı bilinir: ad tek bir unvana uyuyorsa o ilan alınır
      if (!uyan.length && !kart.unvan && !rakam(kart.mersis) && !rakam(kart.sicilNo) && f?.ad) {
        const aday = ilanlar.filter((i) => unvanUyar(unvani(i), f.ad));
        if (new Set(aday.map((i) => norm(unvani(i)))).size === 1) {
          uyan = aday;
          if (!unvanAyni(unvani(aday[0]), f.ad)) { r.benzer = true; r.uyari.push(`Firma yalnız ad benzerliğiyle bulundu: ${unvani(aday[0])}. Doğru firmaysa bilgileri kendiniz işaretleyin.`); }
        }
      }
      if (!uyan.length) {
        r.baska = true;
        r.uyari.push(`Bu gazetede firmanın ilanı bulunamadı. Bulunan ilanlar: ${ilanlar.map(unvani).filter(Boolean).slice(0, 8).join('; ') || 'unvan okunamadı'}. Karta ticaret unvanını ya da MERSİS numarasını yazıp belgeyi yeniden okuyun.`);
        return r;
      }
      if (uyan.length > 1) r.uyari.push('Bu gazetede firmanın birden çok ilanı var; hepsi birlikte okundu, sonucu gazeteyle karşılaştırın.');
      metin = uyan.map((i) => i.metin).join('\n');
      r.alanlar.mudurluk = uyan[0].mudurluk;
    } else r.uyari.push('İlan başlığı bulunamadı; okunan bilgileri gazeteyle karşılaştırın.');
    const te = /(\d{1,2})[./](\d{1,2})[./](\d{4})\s+tarihinde\s+tescil/i.exec(metin.replace(/\s+/g, ' '));
    if (!r.tarih && te) r.tarih = trTarih(te[1], te[2], te[3]);
  }

  const sat = metin.split('\n');
  // Tablolu belgede hücre içi satır kaymasına karşı önce belgenin yazı sırası (etiketten sonraki etikete kadar), sonra hizalı satırlar
  const akisTek = tur === 'levha' || tur === 'tasdikname' ? tek(akis) : '';
  const al = (e, cok) => {
    let d = akisTek ? deger([akisTek], ETIKET[e]) : '';
    if (d.length > 220) d = '';
    return d || deger(sat, ETIKET[e], cok);
  };
  const A = r.alanlar;
  const duz = buyuk(metin.replace(/\s+/g, ' '));
  A.unvan = deger(sat, ['YENİ ÜNVANI', 'YENİ UNVANI', 'YENİ ÜNVAN', 'YENİ UNVAN'], true) || al('unvan', true);
  A.unvan = /^.*?ŞİRKETİ/.exec(buyuk(A.unvan)) ? A.unvan.slice(0, /^.*?ŞİRKETİ/.exec(buyuk(A.unvan))[0].length) : A.unvan;
  A.adres = deger(sat, ['YENİ ADRESİ', 'YENİ ADRES'], true) || al('adres', true);
  A.mersis = /\d{16}/.exec(al('mersis').replace(/[\s-]/g, ''))?.[0] || '';
  if (tur !== 'levha') A.sicilNo = /^\d[\d-]*/.exec(al('sicilNo'))?.[0] || '';
  if (tur !== 'gazete') {
    A.vergiDairesi = al('vergiDairesi');
    A.vkn = /\b\d{10}\b/.exec(al('vkn'))?.[0] || (tur === 'levha' ? /(?<!\d)\d{10}(?!\d)/.exec(duz)?.[0] || '' : '');
    const kod = /(\d{6}|\d{2}\.\d{2}\.\d{2})\s*[-–]?\s*(.*)/.exec(al('faaliyetKodu', true)) || (tur === 'levha' ? /(?<!\d)(\d{6})\s*[-–]\s*([A-ZÇĞİÖŞÜ][^\d]{4,120})/.exec(metin) : null);
    if (kod) { A.nace = naceBicim(kod[1]); A.faaliyet = tek(kod[2]); }
    if (!A.faaliyet) A.faaliyet = al('faaliyet', true);
    A.acilisTarihi = (/\d{1,2}[./]\d{1,2}[./]\d{4}/.exec(al('acilisTarihi'))?.[0] || '').replace(/\//g, '.');
  }
  if (tur === 'gazete') {
    const top = /SERMAYESİ[^;]{0,250}?TOPLAM\s+([\d.]+(?:,\d{2})?)\s*(?:TL|TÜRK LİRASI)/.exec(duz);
    if (top) A.sermaye = top[1].replace(/,00$/, '');
    r.ilanTuru = /KURULUŞ/.test(duz) && /KURUCU/.test(duz) ? 'Kuruluş'
      : [['MÜDÜR', 'Müdür / temsil'], ['TEMSİL', 'Müdür / temsil'], ['SERMAYE', 'Sermaye'], ['ADRES DEĞİŞ', 'Adres değişikliği'], ['PAY DEVR', 'Pay devri']].filter(([a]) => new RegExp(`TESCİL EDİLEN HUSUSLAR[^.]{0,160}${a}`).test(duz)).map((x) => x[1]).filter((x, i, l) => l.indexOf(x) === i).join(', ');
  } else {
    const s = /[\d.]+(?:,\d{2})?/.exec(al('sermaye'))?.[0];
    if (s && s.replace(/\D/g, '').length > 3) A.sermaye = s.replace(/,00$/, '');
  }

  const isletme = f?.tur || (/ANONİM/.test(buyuk(A.unvan)) ? 'as' : /LİMİTED/.test(buyuk(A.unvan)) ? 'ltd' : 'sahis');
  const k = kisileriOku(metin, isletme);
  // Aynı ilanda hem ayrılan hem yeniden seçilen kişi görevdedir
  const cift = k.yetkililer.filter((x) => x.ayrildi && k.yetkililer.some((y) => !y.ayrildi && norm(y.ad) === norm(x.ad)));
  r.yetkililer = k.yetkililer.filter((x) => !cift.includes(x));
  if (cift.length) r.uyari.push(`${cift.map((x) => x.ad).join(', ')} aynı ilanda hem ayrılmış hem seçilmiş görünüyor; görevde sayıldı, gazeteyle karşılaştırın.`);
  // Pay devri ilanında yalnız devredilen paylar yazar; ortak listesi kuruluş ilanından alınır
  if (k.ortaklar.length && (tur === 'tasdikname' || r.ilanTuru === 'Kuruluş')) A.ortaklar = k.ortaklar.map((o) => `${o.ad} – ${o.tckn} – ${o.pay}`).join('\n');
  if (tur === 'levha' && isletme === 'sahis') {
    const ad = al('adSoyad');
    const tc = [al('tckn'), ...(duz.match(/(?<!\d)\d{11}(?!\d)/g) || [])].map((x) => /\d{11}/.exec(x)?.[0] || '').find(tcknGecerli) || '';
    if (ad) r.yetkililer = [{ ad: buyuk(ad), tckn: tc, gorev: 'İşletme sahibi', temsil: 'munferit' }];
    if (!A.unvan) A.unvan = ad;
  }
  for (const [x, d] of Object.entries(A)) if (!d) delete A[x];

  // Yanlış firmaya yüklenen belge
  const celiski = [];
  if (kart.mersis && A.mersis && kart.mersis.replace(/\D/g, '') !== A.mersis) celiski.push('MERSİS no');
  if (kart.vkn && A.vkn && kart.vkn !== A.vkn) celiski.push('vergi no');
  // Sermaye şirketinde MERSİS no, başındaki 0'dan sonra vergi numarasını içerir
  const vergi = A.vkn || kart.vkn, mersis = A.mersis || kart.mersis?.replace(/\D/g, '');
  if (isletme !== 'sahis' && vergi && mersis?.length === 16 && mersis.slice(1, 11) !== vergi && !celiski.length) celiski.push('MERSİS ile vergi no');
  if (kart.unvan && A.unvan && !(kart.mersis && A.mersis) && !(kart.vkn && A.vkn) && tur !== 'gazete' && !unvanUyar(kart.unvan, A.unvan)) celiski.push('unvan');
  if (celiski.length) { r.baska = true; r.uyari.push(`Belge başka bir firmaya ait olabilir: ${celiski.join(', ')} karttakiyle uyuşmuyor.`); }
  if (r.yetkililer.some((x) => !x.ayrildi && !x.tckn)) r.uyari.push('Sicil gazetesi T.C. kimlik numarasını yıldızlı yazar; numaraları karta elle girin.');
  if (!Object.keys(A).length && !r.yetkililer.length) r.uyari.push('Belgeden bilgi çıkarılamadı.');
  return r;
}

// Belgeden okunanlarla kart arasındaki farklar. secili: belge, karttaki bilginin kaynağından eski değilse işaretli gelir
function oneriler(f, o) {
  const liste = [];
  const bt = iso(o.tarih);
  for (const [alan, d] of Object.entries(o.alanlar || {})) {
    const eski = f.alanlar?.[alan] || '';
    if (norm(eski) === norm(d)) continue;
    // Elle yazılan bilgi (kaynağı yok) işaretli gelmez; tarihsiz belgeden (levha) gelen bilgiyi tarihli belge yeniler
    const kay = f.kaynaklar?.[alan];
    liste.push({ tip: 'alan', alan, deger: d, eski, secili: !o.baska && !o.benzer && (!eski || (!!bt && !!kay && bt >= iso(kay.tarih))) });
  }
  for (const k of o.yetkililer || []) {
    const e = (f.yetkililer || []).find((x) => norm(x.ad) === norm(k.ad));
    if (e && !!e.ayrildi === !!k.ayrildi && ['tckn', 'gorev', 'temsil', 'bitis'].every((a) => !k[a] || k[a] === e[a]) && !(k.temsil && !k.bitis && e.bitis)) continue;
    const kt = iso(e?.tarih);
    liste.push({ tip: 'kisi', kisi: k, eski: e || null, secili: !o.baska && !o.benzer && (!e || (!!bt && (e.elle ? !!kt && bt > kt : bt >= kt))) });
  }
  return liste;
}

// Seçilen önerileri karta işler (kartı değiştirir)
function uygula(f, o, secilen, dosya = '') {
  f.alanlar ??= {}; f.kaynaklar ??= {}; f.yetkililer ??= [];
  for (const s of secilen) {
    if (s.tip === 'alan') {
      f.alanlar[s.alan] = s.deger;
      f.kaynaklar[s.alan] = { belge: dosya, tarih: o.tarih || '' };
      continue;
    }
    const dolu = Object.fromEntries(Object.entries(s.kisi).filter(([, d]) => d));
    const e = f.yetkililer.find((x) => norm(x.ad) === norm(s.kisi.ad));
    const yeni = { ...dolu, ayrildi: !!s.kisi.ayrildi, tarih: o.tarih || e?.tarih || '', belge: dosya, elle: false };
    // Yeniden seçimde eski görev süresi geçersizdir
    if (!s.kisi.ayrildi && (s.kisi.temsil || s.kisi.gorev)) { yeni.bitis = s.kisi.bitis || ''; yeni.celiskili = !!s.kisi.celiskili; }
    if (e) { delete yeni.ad; Object.assign(e, yeni); } else f.yetkililer.push({ tckn: '', gorev: '', temsil: '', adres: '', bitis: '', ...yeni });
  }
  return f;
}

globalThis.FirmaKart = { TEMSIL, GOREVLER, BELGE_TURLERI, ALANLAR, norm, iso, tcknGecerli, aktifler, kurul, kisi, imza, kararUyari, formDegerleri, oku, oneriler, uygula };
})();
