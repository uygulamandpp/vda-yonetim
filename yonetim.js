// VD Asistan yönetim ekranı. Kütüphane yok; dışarıdan hiçbir betik yüklenmez.
// Bu dosyada gizli bilgi YOKTUR: adres ve "publishable" anahtar herkese açıktır. Her yetki kontrolü sunucuda
// (vda-yonetim) yapılır: Supabase oturumu + doğrulayıcı kod (aal2) + sabit yönetici kimliği.
"use strict";
(() => {
  const SUPABASE = "https://fldoizkhdxoqgbawftdz.supabase.co";
  const ANAHTAR = "sb_publishable_W8QV7Un6jQTiLAOHXq4-OA_NBIjENVZ";
  const BOSTA_DK = 30;

  // Oturum yalnız bellekte tutulur (sayfa kapanınca/yenilenince yeniden giriş gerekir).
  let oturum = null;          // {access, refresh, bitis(ms)}
  let faktorId = null, kurulumlar = [], olaylar = [], seciliKod = null, sonHareket = Date.now();

  const $ = (id) => document.getElementById(id);
  const el = (etiket, sinif, metin) => {
    const e = document.createElement(etiket);
    if (sinif) e.className = sinif;
    if (metin !== undefined && metin !== null) e.textContent = String(metin);
    return e;
  };
  const ekranlar = ["e-giris", "e-kod", "e-kur", "e-ana"];
  function goster(ad) {
    for (const e of ekranlar) $(e).classList.toggle("gizli", e !== ad);
    $("cikis").classList.toggle("gizli", ad === "e-giris");
    $("bildirim").classList.add("gizli");
  }
  let bildirimZ = 0;
  function bildir(metin, kotu) {
    const b = $("bildirim");
    b.textContent = metin;
    b.classList.toggle("kotu", !!kotu);
    b.classList.remove("gizli");
    clearTimeout(bildirimZ);
    bildirimZ = setTimeout(() => b.classList.add("gizli"), kotu ? 6000 : 3000);
  }

  // ---------- Supabase Auth (REST) ----------
  async function auth(yol, govde, yontem, belirtec) {
    const h = { apikey: ANAHTAR, "Content-Type": "application/json" };
    if (belirtec) h.Authorization = "Bearer " + belirtec;
    const r = await fetch(SUPABASE + "/auth/v1/" + yol, {
      method: yontem || "POST", headers: h, body: govde ? JSON.stringify(govde) : undefined,
      cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    });
    let v = {};
    try { v = await r.json(); } catch (_) { /* boş gövde */ }
    if (!r.ok) {
      const kod = v.error_code || v.code || "";
      const m = {
        invalid_credentials: "E-posta ya da parola hatalı.",
        mfa_verification_failed: "Kod hatalı ya da süresi geçti. Uygulamadaki güncel kodu yaz.",
        mfa_challenge_expired: "Kodun süresi geçti, tekrar dene.",
        over_request_rate_limit: "Çok fazla deneme. Birkaç dakika sonra tekrar dene.",
        over_email_send_rate_limit: "Çok fazla deneme. Birkaç dakika sonra tekrar dene.",
        user_banned: "Bu hesap kapalı.",
      }[kod];
      throw new Error(m || v.msg || v.error_description || v.message || ("Sunucu hatası (" + r.status + ")"));
    }
    return v;
  }
  function oturumKur(v) {
    oturum = { access: v.access_token, refresh: v.refresh_token, bitis: Date.now() + (v.expires_in || 3600) * 1000 };
  }
  async function tazele() {
    if (!oturum || oturum.bitis - Date.now() > 5 * 60 * 1000) return;
    oturumKur(await auth("token?grant_type=refresh_token", { refresh_token: oturum.refresh }));
  }

  // ---------- Yönetim fonksiyonu ----------
  async function yonetim(islem, ek) {
    hareket();
    await tazele();
    const r = await fetch(SUPABASE + "/functions/v1/vda-yonetim", {
      method: "POST", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { apikey: ANAHTAR, Authorization: "Bearer " + oturum.access, "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ islem }, ek || {})),
    });
    let v = {};
    try { v = await r.json(); } catch (_) { /* boş */ }
    if (r.status === 401) {
      cikisYap(true);
      throw new Error("Oturum kapandı (" + (v.hata || "yetkisiz") + "). Tekrar giriş yap.");
    }
    if (!r.ok) throw new Error(v.hata || ("Sunucu hatası (" + r.status + ")"));
    return v;
  }

  // ---------- Giriş akışı ----------
  function mesgul(form, evet) {
    for (const b of form.querySelectorAll("button")) b.disabled = evet;
  }
  $("f-giris").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    mesgul(f, true);
    try {
      const v = await auth("token?grant_type=password", { email: $("g-eposta").value.trim(), password: $("g-parola").value });
      $("g-parola").value = "";
      oturumKur(v);
      const faktorler = ((v.user && v.user.factors) || []).filter((x) => x.factor_type === "totp");
      const dogru = faktorler.find((x) => x.status === "verified");
      if (dogru) {
        faktorId = dogru.id;
        goster("e-kod");
        $("k-kod").value = "";
        $("k-kod").focus();
      } else {
        for (const x of faktorler) await auth("factors/" + x.id, null, "DELETE", oturum.access).catch(() => {});
        const k = await auth("factors", { factor_type: "totp", friendly_name: "VD Asistan " + Date.now(), issuer: "VD Asistan" },
          "POST", oturum.access);
        faktorId = k.id;
        $("kur-qr").src = qrAdresi(k.totp.qr_code);
        $("kur-gizli").textContent = k.totp.secret;
        goster("e-kur");
        $("kur-kod").value = "";
      }
    } catch (h) {
      bildir(h.message, true);
    } finally {
      mesgul(f, false);
    }
  });
  // Auth REST "qr_code"u ham SVG metni olarak verir (supabase-js başına "data:" ekler). İkisini de karşıla.
  function qrAdresi(q) {
    q = String(q || "").trim();
    if (q.startsWith("<")) return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(q);
    const i = q.indexOf(",");
    if (i < 0 || !/^data:image\/svg\+xml/.test(q) || /;base64/.test(q.slice(0, i))) return q;
    let svg = q.slice(i + 1);
    try { svg = decodeURIComponent(svg); } catch (_) { /* zaten ham */ }
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }
  async function koduDogrula(kod) {
    const c = await auth("factors/" + faktorId + "/challenge", {}, "POST", oturum.access);
    const v = await auth("factors/" + faktorId + "/verify", { challenge_id: c.id, code: kod }, "POST", oturum.access);
    oturumKur(v);
    $("kur-gizli").textContent = "";
    $("kur-qr").removeAttribute("src");
    goster("e-ana");
    hareket();
    await kurulumlariYukle();
  }
  for (const [form, girdi] of [["f-kod", "k-kod"], ["f-kur", "kur-kod"]]) {
    $(form).addEventListener("submit", async (e) => {
      e.preventDefault();
      const kod = $(girdi).value.replace(/\D/g, "");
      if (kod.length !== 6) return bildir("6 haneli kodu yaz.", true);
      mesgul(e.target, true);
      try {
        await koduDogrula(kod);
      } catch (h) {
        bildir(h.message, true);
        $(girdi).select();
      } finally {
        mesgul(e.target, false);
      }
    });
  }
  $("kur-kopya").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("kur-gizli").textContent);
      bildir("Anahtar kopyalandı.");
    } catch (_) {
      bildir("Kopyalanamadı; anahtarı elle seç.", true);
    }
  });

  function cikisYap(sessiz) {
    const a = oturum && oturum.access;
    oturum = null; faktorId = null; kurulumlar = []; olaylar = [];
    $("kurulumlar").replaceChildren(); $("olaylar").replaceChildren(); $("guncellemeler").replaceChildren();
    $("ozet").replaceChildren();
    if ($("duzenle").open) $("duzenle").close();
    if (a) auth("logout?scope=local", null, "POST", a).catch(() => {});
    goster("e-giris");
    if (!sessiz) bildir("Çıkış yapıldı.");
  }
  $("cikis").addEventListener("click", () => cikisYap(false));

  function hareket() { sonHareket = Date.now(); }
  for (const o of ["click", "keydown", "touchstart"]) document.addEventListener(o, hareket, { passive: true });
  setInterval(() => {
    if (oturum && Date.now() - sonHareket > BOSTA_DK * 60 * 1000) {
      cikisYap(true);
      bildir(BOSTA_DK + " dakika işlem yapılmadığı için çıkış yapıldı.", true);
    }
  }, 30 * 1000);

  // ---------- Tarih yardımcıları ----------
  function bugun() {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const isoGun = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const gunCoz = (s) => { const [y, a, g] = String(s).split("-").map(Number); return new Date(y, a - 1, g); };
  const trGun = (s) => s ? gunCoz(s).toLocaleDateString("tr-TR") : "—";
  const kalanGun = (s) => Math.round((gunCoz(s) - bugun()) / 864e5);
  function once(iso) {
    if (!iso) return "—";
    const sn = (Date.now() - new Date(iso).getTime()) / 1000;
    if (sn < 90) return "az önce";
    if (sn < 3600) return Math.round(sn / 60) + " dk önce";
    if (sn < 86400) return Math.round(sn / 3600) + " saat önce";
    if (sn < 86400 * 45) return Math.round(sn / 86400) + " gün önce";
    return new Date(iso).toLocaleDateString("tr-TR");
  }
  const trZaman = (iso) => new Date(iso).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });

  // Bir kurulumun görünen durumu
  function durumu(k) {
    if (k.durum === "iptal") return { sinif: "iptal", metin: "İptal" };
    if (k.durum === "aktif") {
      if (!k.lisans_bitis) return { sinif: "aktif", metin: "Lisanslı · süresiz" };
      const g = kalanGun(k.lisans_bitis);
      return g < 0 ? { sinif: "dolan", metin: "Lisans doldu" } : { sinif: "aktif", metin: "Lisanslı · " + g + " gün" };
    }
    const g = kalanGun(k.deneme_bitis);
    return g < 0 ? { sinif: "dolan", metin: "Deneme bitti" } : { sinif: "deneme", metin: "Deneme · " + g + " gün" };
  }

  // ---------- Müşteriler ----------
  async function kurulumlariYukle() {
    try {
      const v = await yonetim("kurulumlar");
      kurulumlar = v.kurulumlar || [];
      kurulumlariCiz();
    } catch (h) {
      bildir(h.message, true);
    }
  }
  function kurulumlariCiz() {
    const sayac = { tumu: kurulumlar.length, aktif: 0, deneme: 0, dolan: 0, iptal: 0 };
    for (const k of kurulumlar) sayac[durumu(k).sinif]++;
    const oz = $("ozet");
    oz.replaceChildren();
    for (const [anah, ad] of [["tumu", "Toplam"], ["aktif", "Lisanslı"], ["deneme", "Deneme"], ["dolan", "Süresi dolan"], ["iptal", "İptal"]]) {
      const d = el("div");
      d.append(el("b", "", sayac[anah]), el("span", "", ad));
      d.addEventListener("click", () => { $("durum-suz").value = anah === "tumu" ? "" : anah; kurulumlariCiz(); });
      oz.append(d);
    }
    const ara = $("ara").value.trim().toLocaleLowerCase("tr-TR"), suz = $("durum-suz").value;
    const liste = $("kurulumlar");
    liste.replaceChildren();
    let n = 0;
    for (const k of kurulumlar) {
      const d = durumu(k);
      if (suz && d.sinif !== suz) continue;
      if (ara && ![k.musteri, k.kurulum_kodu, k.notlar, k.surum].join(" ").toLocaleLowerCase("tr-TR").includes(ara)) continue;
      n++;
      const b = el("button", "musteri");
      b.type = "button";
      b.append(el("div", "ad" + (k.musteri ? "" : " bos"), k.musteri || "Adı girilmemiş"), el("span", "rozet r-" + d.sinif, d.metin));
      const alt = el("div", "alt");
      alt.append(el("code", "", k.kurulum_kodu), el("span", "", "Son görülme: " + once(k.son_gorulme)),
        el("span", "", "Sürüm: " + (k.surum || "—")));
      const tl = k.terminaller || [];
      if (k.terminal || tl.length) alt.append(el("span", tl.length > (k.terminal || 0) ? "asim" : "",
        "Terminal: " + tl.length + "/" + (k.terminal || 0)));
      b.append(alt);
      if (tl.length) b.append(el("div", "terminaller", tl.map((t) => t.ad || "adsız").join(" · ")));
      if (k.terminal_oldugu) b.append(el("div", "terminal-oldu", "Bu bilgisayar artık " +
        (k.terminal_oldugu.musteri || k.terminal_oldugu.kurulum_kodu) + " ana bilgisayarının terminali (" +
        (k.terminal_oldugu.ad || "") + "). Bu lisans kullanılmıyor; kapatabilirsiniz."));
      b.addEventListener("click", () => duzenleAc(k.kurulum_kodu));
      liste.append(b);
    }
    if (!n) liste.append(el("div", "bos-liste", kurulumlar.length
      ? "Aramaya uyan müşteri yok."
      : "Henüz kurulum yok. Müşteri programı ilk açtığında burada görünür."));
  }
  $("ara").addEventListener("input", kurulumlariCiz);
  $("durum-suz").addEventListener("change", kurulumlariCiz);
  $("yenile").addEventListener("click", kurulumlariYukle);

  // ---------- Düzenleme ----------
  function duzenleAc(kod) {
    const k = kurulumlar.find((x) => x.kurulum_kodu === kod);
    if (!k) return;
    seciliKod = kod;
    $("d-baslik").textContent = k.musteri || "Yeni müşteri";
    $("d-kod").textContent = k.kurulum_kodu;
    $("d-surum").textContent = "Sürüm " + (k.surum || "—");
    $("d-gorulme").textContent = "İlk: " + trGun((k.ilk_gorulme || "").slice(0, 10)) + " · Son: " + once(k.son_gorulme);
    $("d-musteri").value = k.musteri || "";
    $("d-durum").value = k.durum;
    $("d-lisans").value = k.lisans_bitis || "";
    $("d-deneme").value = k.deneme_bitis || "";
    $("d-terminal").value = k.terminal || 0;
    const tl = k.terminaller || [], tk = $("d-terminaller");
    tk.replaceChildren();
    if (tl.length) {
      tk.append(el("b", "", "Bağlı terminaller (" + tl.length + "/" + (k.terminal || 0) + ")"));
      for (const t of tl) tk.append(el("div", "", (t.ad || "adsız") + " — son bağlantı: " +
        (t.son ? once(String(t.son).replace(" ", "T")) : "—")));
      tk.classList.remove("gizli");
    } else tk.classList.add("gizli");
    $("d-notlar").value = k.notlar || "";
    $("d-hata").classList.add("gizli");
    alanlariGoster();
    $("duzenle").showModal();
  }
  function alanlariGoster() {
    const d = $("d-durum").value;
    $("d-lisans-satir").classList.toggle("gizli", d !== "aktif");
    $("d-deneme-satir").classList.toggle("gizli", d !== "deneme");
  }
  $("d-durum").addEventListener("change", alanlariGoster);
  for (const b of document.querySelectorAll("[data-ekle]")) {
    b.addEventListener("click", () => {
      const [alan, ne] = b.dataset.ekle.split(":");
      const girdi = $(alan === "lisans" ? "d-lisans" : "d-deneme");
      if (ne === "sil") { girdi.value = ""; return; }
      // Süre dolmuşsa bugünden, dolmamışsa mevcut bitişten itibaren uzat
      let t = girdi.value ? gunCoz(girdi.value) : bugun();
      if (t < bugun()) t = bugun();
      const n = parseInt(ne, 10);
      if (ne.endsWith("g")) t.setDate(t.getDate() + n);
      else if (ne.endsWith("a")) t.setMonth(t.getMonth() + n);
      else t.setFullYear(t.getFullYear() + n);
      girdi.value = isoGun(t);
    });
  }
  $("d-vazgec").addEventListener("click", () => $("duzenle").close());
  $("f-duzenle").addEventListener("submit", async (e) => {
    e.preventDefault();
    const k = kurulumlar.find((x) => x.kurulum_kodu === seciliKod);
    if (!k) return;
    const yeni = {
      musteri: $("d-musteri").value.trim(), durum: $("d-durum").value,
      lisans_bitis: $("d-lisans").value || null, deneme_bitis: $("d-deneme").value || k.deneme_bitis,
      terminal: parseInt($("d-terminal").value || "0", 10), notlar: $("d-notlar").value.trim(),
    };
    const alanlar = {};
    for (const a of Object.keys(yeni)) if ((yeni[a] ?? "") !== (k[a] ?? "")) alanlar[a] = yeni[a];
    if (!Object.keys(alanlar).length) return $("duzenle").close();
    if (yeni.durum === "aktif" && !yeni.lisans_bitis && ("durum" in alanlar || "lisans_bitis" in alanlar) &&
        !confirm("Lisans bitiş tarihi boş: SÜRESİZ lisans verilecek. Emin misin?")) return;
    if (alanlar.durum === "iptal" &&
        !confirm((k.musteri || k.kurulum_kodu) + " iptal edilsin mi?\nProgram bir sonraki lisans kontrolünde kapanır.")) return;
    const hata = $("d-hata");
    hata.classList.add("gizli");
    mesgul(e.target, true);
    try {
      await yonetim("kurulum_guncelle", { kurulum_kodu: k.kurulum_kodu, alanlar });
      Object.assign(k, alanlar);
      $("duzenle").close();
      kurulumlariCiz();
      bildir("Kaydedildi. Müşterinin programı bir sonraki lisans kontrolünde (en geç 1 gün) güncellenir.");
    } catch (h) {
      hata.textContent = h.message;
      hata.classList.remove("gizli");
    } finally {
      mesgul(e.target, false);
    }
  });

  // ---------- Olaylar ----------
  const OLAY_AD = {
    yeni_kurulum: "Yeni kurulum", lisans_hata: "Lisans sorgu hatası",
    sifre_kod_gonderildi: "Parola kodu gönderildi", sifre_yanlis_kod: "Parola: yanlış kod",
    sifre_yenileme_izni: "Parola yenilendi", sifre_sinir: "Parola: deneme sınırı", sifre_hata: "Parola: hata",
    guncelleme_hata: "Güncelleme hatası", yonetim_red: "Yönetim: yetkisiz deneme",
    yonetim_kurulum: "Yönetim: müşteri değişikliği", yonetim_guncelleme: "Yönetim: güncelleme yayını",
    yonetim_guncelleme_kapat: "Yönetim: güncelleme durduruldu",
  };
  const UYARI = new Set(["yonetim_red", "sifre_sinir", "sifre_yanlis_kod", "lisans_hata", "sifre_hata", "guncelleme_hata"]);
  const ALAN_AD = { durum: "durum", lisans_bitis: "lisans bitişi", deneme_bitis: "deneme bitişi", musteri: "müşteri",
    terminal: "terminal", notlar: "not" };
  const DURUM_AD = { aktif: "lisanslı", deneme: "deneme", iptal: "iptal" };
  function ayrinti(o) {
    if (o.tur !== "yonetim_kurulum" || !o.ayrinti) return o.ayrinti || "";
    try {
      const d = JSON.parse(o.ayrinti);
      return Object.keys(d).map((a) => (ALAN_AD[a] || a) + ": " + (a === "durum" ? (DURUM_AD[d[a]] || d[a])
        : /_bitis$/.test(a) ? (d[a] ? trGun(d[a]) : "süresiz") : (d[a] === "" ? "—" : d[a]))).join(", ");
    } catch (_) {
      return o.ayrinti;
    }
  }
  async function olaylariYukle() {
    try {
      olaylar = (await yonetim("olaylar")).olaylar || [];
      const s = $("olay-suz"), onceki = s.value;
      s.replaceChildren(el("option", "", "Tüm olaylar"));
      s.firstChild.value = "";
      for (const t of [...new Set(olaylar.map((o) => o.tur))].sort()) {
        const o = el("option", "", OLAY_AD[t] || t);
        o.value = t;
        s.append(o);
      }
      s.value = onceki;
      olaylariCiz();
    } catch (h) {
      bildir(h.message, true);
    }
  }
  function olaylariCiz() {
    const suz = $("olay-suz").value, tb = $("olaylar");
    tb.replaceChildren();
    for (const o of olaylar) {
      if (suz && o.tur !== suz) continue;
      const tr = el("tr", UYARI.has(o.tur) ? "uyari" : "");
      tr.append(el("td", "nw", trZaman(o.zaman)), el("td", "nw", OLAY_AD[o.tur] || o.tur),
        el("td", "nw", o.kurulum_kodu || ""), el("td", "nw", o.ip || ""), el("td", "ayr", ayrinti(o)));
      tb.append(tr);
    }
    if (!tb.children.length) {
      const tr = el("tr"), td = el("td", "", "Kayıt yok.");
      td.colSpan = 5;
      tr.append(td);
      tb.append(tr);
    }
  }
  $("olay-suz").addEventListener("change", olaylariCiz);
  $("olay-yenile").addEventListener("click", olaylariYukle);

  // ---------- Güncellemeler ----------
  async function guncellemeleriYukle() {
    try {
      const liste = (await yonetim("guncellemeler")).guncellemeler || [];
      const tb = $("guncellemeler");
      tb.replaceChildren();
      for (const g of liste) {
        const tr = el("tr");
        const islem = el("td", "nw");
        if (g.aktif) {
          const b = el("button", "ince", "Durdur");
          b.type = "button";
          b.addEventListener("click", async () => {
            if (!confirm(g.surum + " güncellemesi durdurulsun mu? Henüz almamış müşterilere artık sunulmaz.")) return;
            try {
              await yonetim("guncelleme_kapat", { surum: g.surum });
              bildir(g.surum + " durduruldu.");
              guncellemeleriYukle();
            } catch (h) { bildir(h.message, true); }
          });
          islem.append(b);
        }
        tr.append(el("td", "nw", g.surum), el("td", "nw", g.tur === "tam" ? "Tam kurulum" : "Kod"),
          el("td", "nw", g.boyut ? (g.boyut / 1024 / 1024).toFixed(1) + " MB" : "—"),
          el("td", "nw", trZaman(g.yayin)), el("td", "nw", g.aktif ? "Yayında" : "Durduruldu"), islem);
        tb.append(tr);
      }
      if (!liste.length) {
        const tr = el("tr"), td = el("td", "", "Henüz yayınlanmış güncelleme yok.");
        td.colSpan = 6;
        tr.append(td);
        tb.append(tr);
      }
    } catch (h) {
      bildir(h.message, true);
    }
  }

  // ---------- Güncelleme yükleme (.vdg) ----------
  let vdg = null;
  function b64Cozu(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(s + "=".repeat((4 - s.length % 4) % 4)), (c) => c.charCodeAt(0));
  }
  function b64Yap(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  $("vdg").addEventListener("change", async () => {
    vdg = null;
    $("vdg-bilgi").classList.add("gizli");
    $("vdg-yayinla").classList.add("gizli");
    const f = $("vdg").files[0];
    if (!f) return;
    try {
      if (f.size > 19 * 1024 * 1024) throw new Error("Dosya 19 MB'tan büyük.");
      const u8 = new Uint8Array(await f.arrayBuffer());
      const nl = u8.indexOf(10);
      const satir = new TextDecoder().decode(u8.subarray(0, nl < 0 ? u8.length : nl)).trim();
      const p = satir.split(" ");
      if (p.length !== 3 || p[0] !== "VDG1") throw new Error("Bu bir VD Asistan güncelleme dosyası değil.");
      const b = JSON.parse(new TextDecoder().decode(b64Cozu(p[1])));
      if (!["kod", "tam"].includes(b.tur) || !/^\d+(\.\d+){1,3}$/.test(b.surum)) throw new Error("Dosyanın başlığı eksik.");
      if (b.tur === "kod" && nl < 0) throw new Error("Kod paketi boş.");
      vdg = { satir, b, u8 };
      const kutu = $("vdg-bilgi");
      kutu.replaceChildren();
      const ekle = (ad, deger) => kutu.append(el("b", "", ad), el("span", "", deger));
      ekle("Sürüm", b.surum);
      ekle("Tür", b.tur === "kod" ? "Kod güncellemesi (" + (b.boyut / 1024 / 1024).toFixed(1) + " MB)" : "Tam kurulum");
      if (b.tur === "tam") ekle("İndirme adresi", b.url || "—");
      if (b.en_az_surum) ekle("En az kurulu sürüm", b.en_az_surum);
      ekle("Hazırlanma", b.olusturma ? trZaman(b.olusturma) : "—");
      if (b.notlar) ekle("Notlar", b.notlar);
      kutu.classList.remove("gizli");
      $("vdg-yayinla").classList.remove("gizli");
    } catch (h) {
      bildir(h.message, true);
    }
  });
  $("vdg-yayinla").addEventListener("click", async () => {
    if (!vdg) return;
    const b = vdg.b;
    if (!confirm("VD Asistan " + b.surum + " yayınlansın mı?\nMüşteri programları 6 saat içinde indirip boşta oldukları ilk gece geçer.")) return;
    const d = $("vdg-yayinla");
    d.disabled = true;
    try {
      const ek = { surum: b.surum, tur: b.tur, boyut: b.boyut, sha256: b.sha256, imza: vdg.satir,
                   notlar: b.notlar || "", en_az_surum: b.en_az_surum || "" };
      if (b.tur === "kod") ek.dosya_b64 = b64Yap(vdg.u8); else ek.url = b.url;
      await yonetim("guncelleme_yukle", ek);
      bildir("VD Asistan " + b.surum + " yayınlandı.");
      $("vdg").value = ""; vdg = null;
      $("vdg-bilgi").classList.add("gizli"); d.classList.add("gizli");
      guncellemeleriYukle();
    } catch (h) {
      bildir(h.message, true);
    } finally {
      d.disabled = false;
    }
  });

  // ---------- Sekmeler ----------
  for (const b of document.querySelectorAll("[data-sekme]")) {
    b.addEventListener("click", () => {
      for (const x of document.querySelectorAll("[data-sekme]")) x.classList.toggle("secili", x === b);
      for (const s of document.querySelectorAll(".sekme")) s.classList.toggle("gizli", s.id !== "s-" + b.dataset.sekme);
      ({ kurulumlar: kurulumlariYukle, olaylar: olaylariYukle, guncellemeler: guncellemeleriYukle })[b.dataset.sekme]();
    });
  }

  goster("e-giris");
})();
