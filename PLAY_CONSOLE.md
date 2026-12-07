# KAZE Drift: Google Play'e yükleme rehberi

Oyun Google Play'e hazır: mağaza (uygulama içi satın almalar), Android 16 hedefi (API 36), Play'in istediği
AAB paketi, yükleme anahtarı ve mağaza sayfası görselleri hazır. Aşağıdaki adımları Play Console'da sen yapacaksın.

## Dosyalar

| Dosya | Ne için |
|---|---|
| `KAZE-Drift-v1.34-play.aab` | **Play Console'a yüklenecek paket.** Yükleme anahtarıyla imzalı. |
| `KAZE-Drift-v1.34.apk` | Telefona elle kurmak için (eski APK'larla aynı imzalı, üstüne kurulur). Play'e **yüklenmez**. |
| `kaze-upload.jks` + `UPLOAD-KEY.txt` | **Yükleme anahtarı ve şifresi.** Güvenli bir yerde sakla (bulut + yedek). Her güncellemede bu anahtar gerekir. |
| `play-listing/` | Mağaza sayfası: tanıtım görseli 1024x500, 5 ekran görüntüsü 1920x1080. |
| `docs/privacy-policy.md` | Gizlilik politikası metni (bir web adresinde yayınlanmalı). |

Uygulama simgesi (512x512): `public/icons/icon-512.png`.

## 1. Geliştirici hesabı
1. https://play.google.com/console adresinden geliştirici hesabı aç (tek seferlik 25 $, kimlik doğrulama).
2. **Ödeme profili** (Ayarlar > Ödeme profili) olmadan ücretli ürün satılamaz: banka hesabı ve vergi bilgilerini gir.
3. **Önemli:** Kasım 2023'ten sonra açılan *kişisel* hesaplar, uygulamayı herkese açmadan önce **en az 12 test
   kullanıcısıyla 14 gün kapalı test** yapmak zorunda. (Kurumsal hesaplarda bu şart yok.)

## 2. Uygulamayı oluştur
- Uygulama adı: **KAZE Drift** · Varsayılan dil: Türkçe · Uygulama/Oyun: **Oyun** · Ücretsiz.
- Paket adı (AAB'nin içinde): **`com.kazedrift.game`**. İlk yüklemeden sonra **değişmez**.
- **Play Uygulama İmzalama**'yı kabul et (varsayılan). Google uygulamayı kendi anahtarıyla imzalar; bizim
  anahtarımız sadece *yükleme anahtarı*. Kaybolursa Play Console'dan sıfırlatılabilir (birkaç gün sürer).
- Yükleme anahtarının parmak izi (Play Console > Uygulama bütünlüğü'nde görünür):
  `SHA-256 0D:8E:4C:25:F6:A3:F5:5A:33:A8:EA:E7:A3:5A:B0:31:29:11:23:D4:0B:99:C5:A1:0A:A1:98:BC:E7:6C:5B:56`

## 3. İlk paketi yükle (dahili test)
1. Test ve yayınlama > **Dahili test** > Yeni sürüm > `KAZE-Drift-v1.34-play.aab` yükle.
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
| `kaze_no_ads` | Reklamları kaldır | 2,99 $ | Reklam yok (Premium'da da var) |
| `kaze_starter` | Başlangıç paketi | 1,99 $ | ¥ 75.000 + Mazda RX-7 FD3S, oyuncu başına bir kez |
| `kaze_yen_50k` | ¥ 50.000 | 0,99 $ | ¥ 50.000 (tekrar alınabilir) |
| `kaze_yen_150k` | ¥ 150.000 | 2,49 $ | ¥ 150.000 (tekrar alınabilir) |
| `kaze_yen_400k` | ¥ 400.000 | 4,99 $ | ¥ 400.000 (tekrar alınabilir) |
| `kaze_yen_1m` | ¥ 1.000.000 | 9,99 $ | ¥ 1.000.000 (tekrar alınabilir) |

Ürünleri **Etkin** yap. Birkaç saat içinde oyundaki mağazada gerçek fiyatlar görünür. O zamana kadar mağaza
"ürünler henüz yayında değil" der.

**Oyunda şu an reklam yok.** "Reklamları kaldır" ürünü bu yüzden kartında "oyunda şu an reklam yok, bununla
sana hiç gösterilmeyecek" diyor. Reklam (AdMob) eklendiğinde `src/store/catalog.ts` içindeki `ADS_LIVE = true`
yapılacak; reklamlar da yalnızca `adsRemoved()` yanlış olan oyunculara gösterilecek. İstersen reklam gelene
kadar bu ürünü Play Console'da etkinleştirme.

## 5. Mağaza sayfası ve beyanlar (Politika > Uygulama içeriği)
- **Ana mağaza girişi**: kısa açıklama (80 karakter), tam açıklama, simge 512x512, tanıtım görseli 1024x500,
  en az 2 telefon ekran görüntüsü (`play-listing/`). Hazır kısa açıklama önerisi:
  *"Japon dağ yollarında gerçekçi drift: yarış, drift düellosu ve arkadaşlarınla online."*
- **Gizlilik politikası**: `docs/privacy-policy.md` metnini bir web sayfasında yayınla (GitHub Pages, Google Sites
  vb.) ve adresini gir. Metindeki iletişim e-postasını kendi adresinle değiştir.
- **Reklamlar**: "Hayır, uygulamamda reklam yok" (reklam eklenene kadar).
- **Uygulama erişimi**: tüm özellikler kısıtlamasız.
- **İçerik derecelendirmesi (IARC anketi)**: Oyun; şiddet yok; kullanıcılar etkileşime geçebilir mi: online modda
  yalnızca oda kodunu paylaşan arkadaşlar birlikte sürer, sohbet yok; **dijital ürün satın alma: evet**.
- **Hedef kitle**: 13 yaş ve üzeri (uygulama içi satın almalar ve online mod yüzünden çocuklara yönelik
  "Aileler" programına girmemek için).
- **Veri güvenliği**: Geliştiriciye veri gönderilmiyor; ilerleme yalnızca telefonda. Satın almaları Google Play
  işler. Online modda telefonlar birbirine doğrudan (WebRTC) bağlanır; bağlantı kurulurken PeerJS eşleştirme
  sunucusu ve Google STUN sunucuları IP adresini görür (kaydedilmez, oyun tarafından toplanmaz). Önerilen
  cevap: "Veri toplanmıyor / paylaşılmıyor", aktarım şifreli (WebRTC DTLS).

## 6. Satın almayı dene
Dahili test sürümünü Play'den kurduktan sonra: Ana menü > **04 Mağaza**. Lisans testi hesabıyla "Test kartı,
her zaman onaylar" ve "yavaş test kartı" (bekleyen ödeme) seçeneklerini dene. Yen paketi parayı bir kez eklemeli;
Premium "Sahipsin" olmalı; oyunu silip tekrar kurunca **Geri yükle** Premium'u geri getirmeli.

## 7. Sonraki güncellemeler
- Her sürümde `android/app/build.gradle` içindeki `versionCode` bir artar (şu an 35).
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
