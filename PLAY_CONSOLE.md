# KAZE Drift: Google Play'e yükleme rehberi

Oyun Google Play'e hazır: mağaza (uygulama içi satın almalar), reklamlar (AdMob), Android 16 hedefi (API 36),
Play'in istediği AAB paketi, yükleme anahtarı ve mağaza sayfası görselleri hazır. Aşağıdaki adımları Play Console'da
ve AdMob'da sen yapacaksın.

## Dosyalar

| Dosya | Ne için |
|---|---|
| `KAZE-Drift-v1.41-play.aab` | **Gerçek reklamlı, yayına çıkacak paket** (sürüm kodu 46). Yükleme anahtarıyla imzalı. |
| `KAZE-Drift-v1.41-test-ads-play.aab` | **Test reklamlı paket** (sürüm kodu 45): sadece Google'ın "Test Ad" reklamları, tıklamak serbest. Dahili/kapalı test için. |
| `KAZE-Drift-v1.41-test-ads.apk` | Test reklamlı, telefona elle kurmak için. Play'e **yüklenmez**. |
| `KAZE-Drift-v1.41.apk` | Gerçek reklamlı, telefona elle kurmak için. Play'e **yüklenmez**. |
| `app-ads.txt` | AdMob için web sitene konacak dosya (yayıncı kimliğini yazınca). |
| `kaze-upload.jks` + `UPLOAD-KEY.txt` | **Yükleme anahtarı ve şifresi.** Güvenli bir yerde sakla (bulut + yedek). Her güncellemede bu anahtar gerekir. |
| `play-listing/` | Mağaza sayfası: tanıtım görseli 1024x500, 5 ekran görüntüsü 1920x1080. |
| `site/` | Oyunun web sitesi: tanıtım sayfası, gizlilik politikası (`privacy.html`) ve `app-ads.txt`. https://sqartin.github.io adresinde yayınlanır. |
| `docs/privacy-policy.md` | Gizlilik politikası metni (sitedeki `privacy.html` ile aynı). |

Uygulama simgesi (512x512): `public/icons/icon-512.png`.

## 1. Geliştirici hesabı
1. https://play.google.com/console adresinden geliştirici hesabı aç (tek seferlik 25 $, kimlik doğrulama).
2. **Ödeme profili** (Ayarlar > Ödeme profili) olmadan ücretli ürün satılamaz: banka hesabı ve vergi bilgilerini gir.
3. **Önemli:** Kasım 2023'ten sonra açılan *kişisel* hesaplar, uygulamayı herkese açmadan önce **en az 12 test
   kullanıcısıyla 14 gün kapalı test** yapmak zorunda. (Kurumsal hesaplarda bu şart yok.)

## 2. Uygulamayı oluştur
- Uygulama adı: **KAZE Drift** · Varsayılan dil: Türkçe · Uygulama/Oyun: **Oyun** · Ücretsiz.
- Paket adı (AAB'nin içinde): **`com.rapstargaming.kazedrift`** (Java kodunun iç adı `com.kazedrift.game` olarak kaldı, Play'i etkilemez). İlk yüklemeden sonra **değişmez**.
- **Play Uygulama İmzalama**'yı kabul et (varsayılan). Google uygulamayı kendi anahtarıyla imzalar; bizim
  anahtarımız sadece *yükleme anahtarı*. Kaybolursa Play Console'dan sıfırlatılabilir (birkaç gün sürer).
- Yükleme anahtarının parmak izi (Play Console > Uygulama bütünlüğü'nde görünür):
  `SHA-256 0D:8E:4C:25:F6:A3:F5:5A:33:A8:EA:E7:A3:5A:B0:31:29:11:23:D4:0B:99:C5:A1:0A:A1:98:BC:E7:6C:5B:56`

## 3. İlk paketi yükle (dahili test)
1. Test ve yayınlama > **Dahili test** > Yeni sürüm > `KAZE-Drift-v1.41-test-ads-play.aab` (test reklamlı) yükle.
   Herkese açmadan önce aynı yere `KAZE-Drift-v1.41-play.aab` (gerçek reklamlı) yüklenir: sürüm kodu daha büyük
   olduğu için test sürümünün üstüne güncelleme olarak gelir. Tersi olmaz (küçük sürüm kodu kabul edilmez).
2. Test kullanıcılarına kendi Gmail adresini ekle, sürümü yayınla, katılım linkini telefonda aç ve oyunu
   **Play Store'dan** kur. Elle kurulan APK varsa önce onu kaldır: imzalar farklı olduğu için üstüne kurulmaz.
   Not: Kaldırınca o telefondaki oyun ilerlemesi silinir.
3. Ayarlar > **Lisans testi**: kendi hesabını ekle. Bu hesapla yapılan satın almalar test kartıyla olur,
   para çekilmez.

## 4. Mağaza ürünlerini oluştur
Play ile para kazanma > Ürünler > **Tek seferlik ürünler** > Ürün oluştur. **Ürün kimlikleri birebir aynı olmalı**
(oyun bu kimliklerle arar). Hepsi tek seferlik ürün, satın alma seçeneği "Satın al". Fiyatlar öneri: Play
diğer para birimlerine kendi çevirir, Türkiye fiyatını ayrıca ayarlayabilirsin.

| Ürün kimliği | Ad | Önerilen fiyat | Oyunda ne yapar |
|---|---|---|---|
| `kaze_premium` | KAZE Premium | 4,99 $ | Reklam yok, sürüşlerden %50 fazla para ve XP, tüm arabalar 1. seviyeden açık (¥ ile alınır), iki kat günlük giriş ödülü, PREMIUM rozeti |
| `kaze_no_ads` | Reklamları kaldır | 2,99 $ | Sürüşler arasındaki reklamlar kalkar (Premium'da da var). Ödüllü reklamlar isteğe bağlı kalır |
| `kaze_starter` | Başlangıç paketi | 1,99 $ | ¥ 75.000 + Mazda RX-7 FD3S, oyuncu başına bir kez |
| `kaze_yen_50k` | ¥ 50.000 | 0,99 $ | ¥ 50.000 (tekrar alınabilir) |
| `kaze_yen_150k` | ¥ 150.000 | 2,49 $ | ¥ 150.000 (tekrar alınabilir) |
| `kaze_yen_400k` | ¥ 400.000 | 4,99 $ | ¥ 400.000 (tekrar alınabilir) |
| `kaze_yen_1m` | ¥ 1.000.000 | 9,99 $ | ¥ 1.000.000 (tekrar alınabilir) |

Ürünleri **Etkin** yap. Birkaç saat içinde oyundaki mağazada gerçek fiyatlar görünür. O zamana kadar mağaza
"ürünler henüz yayında değil" der.

## 4b. Reklamlar (AdMob)
Oyunda iki tür reklam var:
- **Geçiş reklamı (Interstitial)**: sürüş bittikten sonra sonuç ekranından çıkarken, en fazla 3 sürüşte bir ve
  en az 3 dakika arayla. İlk 3 sürüşte hiç çıkmaz, sürerken asla çıkmaz, online odada çıkmaz. **Premium veya
  Reklamları kaldır** alan oyuncuya hiç çıkmaz.
- **Ödüllü reklam (Rewarded)**, oyuncu isterse: sonuç ekranında "Reklam izle: +¥ …" (sürüşün parasını bir kez
  daha verir, en fazla ¥ 60.000) ve mağazada "Ücretsiz ¥ 5.000" (günde 5 kez). Herkese açık (Premium'a da).

**v1.36'dan itibaren oyunda KAZE Drift'in kendi AdMob kimlikleri var** (gerçek reklamlar):
uygulama `ca-app-pub-9973251724023580~4759305291`, geçiş birimi `ca-app-pub-9973251724023580/8786180218`,
ödüllü birim `ca-app-pub-9973251724023580/1119443181`.
**v1.38'den itibaren her sürüm iki paket olarak çıkar** (`tools/release.sh`): gerçek reklamlı ve `-test-ads` (Google'ın
örnek kimlikleri, sadece "Test Ad"; sürüm kodu bir eksik). Test paketinde reklama tıklamak serbesttir, gerçek
pakette kendi reklamına tıklama.
Yeni bir hesapta reklamların gelmeye başlaması birkaç saat - birkaç gün sürebilir; o arada reklam düğmeleri
pasif kalır, oyun normal çalışır. Kurulum adımları:
1. https://admob.google.com adresinde AdMob hesabı aç (aynı Google hesabıyla), **Ödemeler**'de banka/vergi bilgisi gir.
2. **Uygulamalar > Uygulama ekle** > Android > "Uygulama Google Play'de yayında mı?": yayınlandıysa ara ve bağla,
   değilse "Hayır" deyip sonra bağla. Adı: KAZE Drift. Çıkan **Uygulama kimliği** `ca-app-pub-XXXX~YYYY` biçimindedir.
3. Bu uygulamada iki **reklam birimi** oluştur: **Geçiş reklamı** ("Sürüş arası") ve **Ödüllü** ("Ödül").
   Her birinin kimliği `ca-app-pub-XXXX/ZZZZ` biçimindedir.
4. Bu üç kimliği bana gönder (gizli değiller), oyuna yazıp yeni APK/AAB derleyeyim. Kendin yapmak istersen:
   uygulama kimliği `android/app/build.gradle` içinde `admobAppId`, iki birim kimliği `src/ads/config.ts` içinde.
5. **Gizlilik ve mesajlaşma > GDPR (Avrupa düzenlemeleri)**: bir onay mesajı oluştur ve yayınla. Avrupa / İngiltere'deki
   oyuncular ilk açılışta Google'ın onay formunu görür; oyun bunu kendisi gösterir (Ayarlar > Oyun & Dil >
   "Reklam gizlilik seçenekleri" ile sonradan değiştirilebilir). Bu mesaj olmadan Avrupa'da reklam çıkmaz.
6. **app-ads.txt**: Play Console'daki mağaza girişinde bir **web sitesi** adresi olmalı (GitHub Pages olur).
   `app-ads.txt` dosyası hazır (yayıncı kimliği `pub-9973251724023580`); dosyayı sitenin köküne koy (`https://siten/app-ads.txt`).
7. Kendi gerçek reklamlarına **tıklama**: AdMob hesabı kapatılabilir. Test için AdMob > Ayarlar > Test cihazları'na
   telefonunu ekle.

## 5. Mağaza sayfası ve beyanlar (Politika > Uygulama içeriği)
- **Ana mağaza girişi**: kısa açıklama (80 karakter), tam açıklama, simge 512x512, tanıtım görseli 1024x500,
  en az 2 telefon ekran görüntüsü (`play-listing/`). Hazır kısa açıklama önerisi:
  *"Japon dağ yollarında gerçekçi drift: yarış, drift düellosu ve arkadaşlarınla online."*
- **Gizlilik politikası**: `https://sqartin.github.io/privacy.html` (site `site/` klasöründe; GitHub'daki
  `sqartin.github.io` deposunda yayınlanır).
- **Web sitesi** (Mağaza ayarları > İletişim bilgileri): `https://sqartin.github.io`. AdMob, `app-ads.txt`
  dosyasını bu adresin kökünde arar: `https://sqartin.github.io/app-ads.txt`.
- **Reklamlar**: "**Evet**, uygulamamda reklam var".
- **Reklam kimliği** (Politika > Uygulama içeriği > Reklam kimliği): "Evet", amaç: **Reklam veya pazarlama**.
  (AdMob kütüphanesi `AD_ID` iznini ekliyor.)
- **Uygulama erişimi**: tüm özellikler kısıtlamasız.
- **İçerik derecelendirmesi (IARC anketi)**: Oyun; şiddet yok; kullanıcılar etkileşime geçebilir mi: online modda
  yalnızca oda kodunu paylaşan arkadaşlar birlikte sürer, sohbet yok; **dijital ürün satın alma: evet**.
- **Hedef kitle**: 13 yaş ve üzeri (uygulama içi satın almalar ve online mod yüzünden çocuklara yönelik
  "Aileler" programına girmemek için).
- **Veri güvenliği**: Oyun geliştiriciye veri göndermez; ilerleme yalnızca telefonda. Satın almaları Google Play
  işler. **AdMob (Google Mobile Ads SDK)** ise reklam için veri toplar ve Google'a gönderir; Google'ın AdMob için
  önerdiği cevaplar (https://developers.google.com/admob/android/privacy/play-data-disclosure):
  - **Toplanan ve paylaşılan**: Konum > *Yaklaşık konum* (IP adresinden); Uygulama etkinliği > *Uygulama
    etkileşimleri*; Uygulama bilgileri ve performansı > *Kilitlenme günlükleri*, *Teşhis*; Cihaz veya diğer
    kimlikler > *Cihaz veya diğer kimlikler* (reklam kimliği).
  - Amaçlar: **Reklam veya pazarlama**, **Analiz**, **Sahtekarlık önleme, güvenlik ve uyumluluk**.
  - Veriler aktarım sırasında şifrelenir: **Evet**. Kullanıcı verilerin silinmesini isteyebilir mi: reklam kimliği
    telefonun ayarlarından sıfırlanabilir.
  - Online mod: telefonlar birbirine doğrudan (WebRTC, şifreli) bağlanır; PeerJS eşleştirme sunucusu ve Google
    STUN sunucuları bağlantı sırasında IP adresini görür (oyun toplamaz, kaydetmez).

## 6. Satın almayı ve reklamları dene
Dahili test sürümünü Play'den kurduktan sonra: Ana menü > **04 Mağaza**. Lisans testi hesabıyla "Test kartı,
her zaman onaylar" ve "yavaş test kartı" (bekleyen ödeme) seçeneklerini dene. Yen paketi parayı bir kez eklemeli;
Premium "Sahipsin" olmalı; oyunu silip tekrar kurunca **Geri yükle** Premium'u geri getirmeli.
Reklamlar: mağazada "Ücretsiz ¥ 5.000 > İzle" bir test reklamı açmalı, kapatınca para eklenmeli. 3 sürüşten sonra
sonuç ekranından çıkarken geçiş reklamı çıkmalı; "Reklamları kaldır" alındıktan sonra çıkmamalı.

## 7. Sonraki güncellemeler
- Her sürümde `android/app/build.gradle` içindeki `versionCode` bir artar (`appVersionCode`, şu an 46; test paketi 45).
- AAB yeniden derlemek için `android/kaze-upload.jks` dosyası ve `android/keystore.properties` gerekir:
  ```
  storeFile=kaze-upload.jks
  storePassword=<UPLOAD-KEY.txt içindeki şifre>
  keyAlias=kaze-upload
  keyPassword=<aynı şifre>
  ```
  Bu iki dosya **git'e girmez** (`.gitignore`). Yeni bir oturumda Play için derleme istersen ikisini yükle, ya da
  `npm run build && npx cap sync android && cd android && ./gradlew bundleRelease` komutunu kendi bilgisayarında çalıştır.

## Teknik notlar
- Satın almalar: `android/app/src/main/java/com/kazedrift/game/BillingPlugin.java` (Google Play Billing 8.3),
  `src/store/billing.ts` (ödeme önce oyuncuya verilir, sonra Google Play'de bitirilir: yen paketleri *consume*,
  diğerleri *acknowledge*; yarıda kalan satın almalar her açılışta tamamlanır; aynı satın alma iki kez ödenmez),
  `src/store/catalog.ts` (ürün listesi), `src/game/profile.ts` (`grantPurchase`, `syncOwned`, Premium etkileri).
- Doğrulama telefonda yapılıyor. Hile yapmak isteyen kayıt dosyasını değiştirebilir (tek oyunculu oyun).
  İleride sunucu tarafında Google Play Developer API ile satın alma doğrulaması eklenebilir.
- Tarayıcıda/geliştirme sunucusunda mağaza "test mağazası" olarak çalışır (`?iap=mock`): satın almalar
  ücretsiz ve anında olur. `tools/store-e2e.cjs` bunu test eder.
- Reklamlar: `src/ads/ads.ts` (@capacitor-community/admob 7.2: onay formu, geçiş + ödüllü reklam, önceden yükleme),
  kurallar ve kimlikler `src/ads/config.ts`. Geliştirme sunucusunda (`?ads=mock`) "TEST AD" ekranı çıkar;
  `tools/ads-music-e2e.cjs` bunu test eder. `ADS_LIVE = false` (`src/store/catalog.ts`) bütün reklamları kapatır.
