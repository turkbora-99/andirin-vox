# Andırın VOX — Mimari ve Tasarım

Andırın VOX Android odaklı bir PTT arayüzüdür: LAN modu mevcut Wi‑Fi/hotspot UDP multicast yolunu, WAN modu WebRTC DataChannel'i, Otomatik Hibrit ise iki taşımanın eşzamanlı çalışmasını hedefler. Dört sekme `Telsiz`, `Arazi`, `Mesajlar` ve `Ayarlar` olarak kalır. Web/Expo Go önizlemesi gerçek UDP, WebRTC, mikrofon veya Android servis davranışı sağlamaz.

## Tasarım sistemi

Uygulama koyu saha paneli ile ölçüm HUD'ını birleştirir. Eylem ve durum metni renk, ikon ve şekille birlikte gösterilir. Cyan bağlantı/eylem, lime hazır, green alım, coral yayın/hata, amber meşgul/belirsiz durum içindir. Telemetri yoksa `—` görünür. Uzun açıklamalar kısa durum etiketi ve bilgi modalına taşınır.

Renk, tipografi, aralık, geometri ve durum tokenlarının kanonik kaynağı [`docs/design-system.md`](docs/design-system.md) dosyasıdır. Ekranların bileşen ve veri akışı [`docs/screen-architecture.md`](docs/screen-architecture.md) içinde açıklanır.

## Uygulama katmanları

1. `app/(tabs)/*` dört ekranı ve tab rozetini içerir.
2. `components/vox/field-chrome.tsx` tek satır HUD, bilgi modalı, durum rozeti, ses spektrumu ve sayaç halkasını sağlar.
3. `components/vox/ui.tsx` ortak ekran, kart, düğme ve toast bileşenlerini sunar; ekranlar güvenli alan insetlerini kullanır.
4. `components/vox/ActiveStations.tsx` Telsiz ve Mesajlar'da yalnız native servisten gelen aktif doğrulanmış istasyon listesini ortak sunar; Wi‑Fi/hotspot algısı, yerel servis hazır durumu ve eş sayısı ayrı gösterilir.
5. `lib/radio-context.tsx` ayarları, SecureStore anahtarını, bağlantı/PTT/mesaj/konum durumunu ve native ses/istasyon telemetrisini bir araya getirir. Geçici canlı konumlar istasyon kimliğine göre tutulur, aktif istasyon görünürlüğünü kaybedince anında silinir; aktif kalsa bile 15 saniye yeni konum almazsa expiry timer state'ten temizler. Harita da aynı tazelik sınırını uygular. Eşik canlılık göstergesi için ürünün başlangıç tercihidir; bu telemetri mesaj/unread akışına girmez. `lib/radio-key.ts` 32 UTF‑8 bayt eşiğini ve OS kriptografik rastgele kaynağından anahtar üretimini ortaklaştırır.
6. `src/core-protocol` TypeScript paket kodlama/çözme, HMAC, AES-GCM, konum/metin yükleri ve tekrar penceresi araçlarını içerir.
7. `src/ptt` demo ve testlerde kullanılan PTT durum makinesidir.
8. `modules/vox-radio/src` Expo Modules sözleşmesidir. `modules/vox-radio/android` Kotlin protokolü, UDP taşıması, ses I/O ve foreground servisini içerir.
9. Tek seferlik konum `expo-location` ile foreground'da okunur. Canlı paylaşım ayrı, varsayılanı kapalı bir native opt-in'dir: kullanıcı görünür ekran üzerinden foreground konum izni verir, native radyo foreground service'ini `location` türüne yükseltir ve 5 saniye/5 metre eşiğinde HMAC doğrulamalı `LIVE_LOCATION=7` frame'i yollar. Arka plan konum izni istenmez; Android'in devam eden foreground-service bildirimi paylaşım açıkken görünür. Oturum kapanması veya kullanıcının durdurması listener'ı kaldırır.
10. Ayarlar'daki ağ kısayolları Android `Linking.sendIntent` ile Wi‑Fi (`android.settings.WIFI_SETTINGS`) veya tethering (`android.settings.TETHER_SETTINGS`) ekranını açar. OEM ekranı sunmazsa genel sistem Ayarları'na düşer; ağ bağlantısı uygulama tarafından kurulmaz.

## WAN ve hibrit taşıma

LAN taşıması `UdpRadioTransport` ve mevcut v2/v3 radyo paketlerini kullanmaya devam eder. WAN aynı kimlik doğrulamalı radyo paketini DTLS'li WebRTC DataChannel içinde taşır; uygulama AES-256-GCM/HMAC katmanı, DataChannel/DTLS'den bağımsız olarak korunur. HMAC anahtarı HTTP veya signaling mesajına eklenmez. Oda kimliği `HMAC-SHA256(channelKey, "andirinvox-room-v1|group|port|channel")` bağlamından; oda capability proof'u ise farklı v1 bağlamından türetilir. Sunucu yalnızca geçici proof hash'ini bellekte tutar, ham kanal anahtarını almaz veya loglamaz.

WSS `/api/wan-signaling` sadece `join`, `offer`, `answer` ve `ice` mesajlarını geçici olarak iletir. İlk peer oda capability proof'unu kurar; sonraki peers aynı proof'u sunmadan odaya giremez. TURN credential endpoint'i yalnız etkin odada proof'u doğrulayınca kısa TTL Coturn REST credential verir. Oda ve peer state'i tek backend process'indedir; dağıtım tek instance olarak sınırlandırılır. Coturn'ta total/user quota ve bitrate limitleri, edge'de TLS ve IP hız sınırı gerekir. Oda proof'u istasyon kimliği veya kanal anahtarından bağımsız bir yetki sistemi değildir; ortak anahtarı bilen herkes katılabilir ve grup içi kötü niyete karşı per-station identity sağlamaz.

WAN audio codec'i 16 kHz mono, 20 ms Opus hedefiyle kullanılır; iki peer uyumlu codec protokol el sıkışmasını tamamlamadan `AUDIO` yayınlanmaz. LAN codec'i ham PCM16 olarak değişmeden kalır. HYBRID aynı mantıksal audio frame'in tür, oturum ve sıra numarasını iki yolda korur; ses payload'ları ise aynı değildir: LAN legacy uyumlu PCM16, WAN Opus taşır. Alıcı önce HMAC/replay doğrulaması yapar, sonra geliş taşımasına göre jitter buffer içinde PCM/Opus etiketini kullanır; aynı sıra numaralı ikinci frame replay guard tarafından atılır. Kontrol, metin ve konum yükleri iki yolda aynı kalır. ICE restart `ConnectivityManager.NetworkCallback` ağ değişiminde denenir. Bir taşıma kaybolup diğeri çalışıyorsa oturum sürer ve kullanılabilir yol durumu gösterilir; ikisi de yoksa oturum kapatılır.

Expo modülü açılışta yalnızca WebRTC Java API'sinin APK'da bulunduğunu kontrol eder; JNI/native PeerConnectionFactory LAN açılışında başlatılmaz. Gerçek factory yalnızca kullanıcı WAN oturumu başlatınca oluşturulur; native linkage hatası oturum hata olayı olarak UI'a taşınır. `webRtc:true` yalnız paket bileşeninin varlığını gösterir, cihaz desteği veya çalışan ağ oturumu kanıtı değildir. WAN taşıması Android compile ve gerçek cihaz kabul testleri geçmeden çalışır kabul edilmemelidir. Self-host Docker/Caddy/Coturn paketi yalnız dağıtım talimatı/konfigürasyon şablonudur; ücretli sunucu veya servis başlatılmış değildir.

## Paket protokolü

Bütün çok baytlı alanlar big-endian'dir. UDP datagramı dış HMAC etiketi dahil en çok 1.200 bayttır. Her iki sürümde başlık 20 bayttır.

| Ofset | Boyut | Alan |
| --- | ---: | --- |
| 0 | 2 | Magic: ASCII `VX` |
| 2 | 1 | Sürüm: açık kipte `2`, şifreli kipte `3` |
| 3 | 1 | START=1, AUDIO=2, END=3, HEARTBEAT=4, TEXT=5, LOCATION=6, LIVE_LOCATION=7 |
| 4 | 1 | Kanal: wire değeri 1–15; arayüz 1–8 |
| 5 | 4 | Paket türü başına unsigned sıra numarası |
| 9 | 4 | Unix epoch saniyesi |
| 13 | 4 | Oturum için unsigned 32 bit session ID |
| 17 | 1 | Gönderen kimliğinin UTF‑8 bayt uzunluğu, 1–32 |
| 18 | 2 | Wire payload uzunluğu |
| 20 | değişken | Gönderen kimliği ve payload |
| son | 16 | Başlık ve gövde üstündeki HMAC-SHA256 ilk 16 baytı |

Şifreleme kapalıyken v2 payload'ı açık taşır; dış HMAC doğruluk/bütünlük denetimi yapar, gizlilik sağlamaz. Şifreleme açıkken v3 kullanılır. AES‑256 anahtarı `SHA‑256(kanal anahtarı)` ile türetilir. Payload, rastgele 12 bayt nonce, AES‑GCM ciphertext ve 16 bayt GCM etiketi içerir. Başlık ve gönderen alanı GCM AAD'sidir. Dış HMAC şifreli payload'ı da kapsar ve GCM çözmeden önce doğrulanır. İstemciler aynı kipte olmalıdır; v2/v3 kip uyuşmazlığındaki paketler reddedilir.

Anahtar bütün eşlerde ortaktır. İstasyon kimliği tek başına kriptografik kimlik kanıtı değildir; ortak anahtarı bilen bir katılımcı başka kimlik kullanabilir. Anahtar rotasyonu, istasyon başına anahtar ve ileri gizlilik yoktur. QR/yapılandırma kodu kanal anahtarını düz metin olarak içerir.

`LOCATION` ve `LIVE_LOCATION` yükü 24 bayttır: enlem double, boylam double, doğruluk float (`-1` bilinmiyor), rakım float (NaN bilinmiyor). Tek-seferlik `LOCATION` mesaj/unread üretir; `LIVE_LOCATION` yalnız geçici konum telemetrisini günceller. `TEXT` 1–512 UTF‑8 bayttır. Mesaj arayüzü 180 karakter sınırı uygular.

Mikrofondan alınan çerçeve 16 kHz mono PCM16, 20 ms ve 640 bayttır. LAN'da PCM olarak gönderilir (yaklaşık 256 kbit/s ham örnek hızı); WAN'da gerçek Concentus Opus kodlayıcısı 20 kbit/s hedefiyle değişken uzunluklu paket üretir. HYBRID her taşıma için bu iki ayrı yük biçimini kullanır; codec işaretleyicisi yalnız cihaz içi jitter buffer'a eklenir, eski LAN wire formatı değişmez.

## Android servis ve telemetri

`ACTION_START` foreground servisini başlatır. Servis komutlarını tek executor'da sıralar. PTT yayın başlangıcında 30 saniyelik native zaman aşımı kurar; UI sayacı ikincil korumadır. Serbest bırakma/hata yolları ses yakalama, ses efektleri, audio focus, multicast kilidi ve CPU kilidini bırakır.

Ses seviyesi AudioRecord'dan alınan PCM16 çerçevesinin RMS değeriyle dBFS olarak hesaplanır ve en fazla saniyede 10 kez `onAudioLevel` ile gönderilir. AEC/NS/AGC alanları Android efektlerinin gerçek etkin durumudur. İlk olay gelene kadar UI değeri ölçülmüyor gösterir.

Her yerel istasyon iki saniyede bir HEARTBEAT yoklaması yollar. Uyumlu eş yanıtından RTT ölçülür. Bir istasyon son HMAC doğrulanmış geçerli paketten sekiz saniye sonra aktif listeden düşer; aynı anda geçici canlı pin'i de silinir. Eski v2 eşler ya da heartbeat yanıtlamayan istemciler için RTT garantisi yoktur. Multicast ve AP isolation durumu otomatik doğrulanmaz. UI, Wi‑Fi/hotspot algısını, yerel soket hazır durumunu ve doğrulanmış eş sayısını ayrı gösterir; taşıma multicast-only'dir ve hotspot/guest AP filtrelemesi için unicast fallback sunmaz.

## Harita ve konum

Harita OpenTopoMap raster karolarını çevrimiçi yükler. Varsayılan merkez Andırın'dır (37.57639, 36.35056). Kullanıcı konum düğmesiyle foreground fix alınır. Haritada geçmiş tek-seferlik mesaj konumları ve ayrı canlı aktif-peer işaretleri bulunabilir. Canlı pin adı, doğruluk ve son güncelleme yaşı gösterilir; yalnız aktif HMAC doğrulanmış peer'lerin son 15 saniyede alınmış konumu render edilir. Daha eski konum state'ten de silinir. Kendi son konum işareti foreground fix/canlı konum olaylarıyla beslenir. Doğruluk halkası mevcut ölçülen fix doğruluğuyla çizilir. Mesafe/kerteriz, mevcut konum ve seçilen paylaşılan pin birlikte varsa hesaplanır; cihaz pusulası heading'i iddia edilmez.

Karolar çevrimdışı indirilmez ve çevrimdışı harita garantisi yoktur. Atıf harita üstünde görünür. GPS ve LAN iletişimi karo indirme durumundan bağımsızdır.

## Doğrulama ve sınırlar

TypeScript kontrolü, Vitest, lint ve Expo bağımlılık kontrolü çalıştırılabilir. Kotlin kaynak testleri Android SDK/Gradle/adb bulunmadığı için bu Sandbox'ta koşturulamaz. Android derlemesi ve fiziksel cihaz kabul testi yapılmış sayılmaz. Multicast/hotspot, canlı konum izni/servis bildirimi, ekran kilidi, OEM pil politikası ve ses efektleri gerçek cihazlarda doğrulanmalıdır. Bu uygulama yaşam güvenliği sertifikalı telsiz değildir.
