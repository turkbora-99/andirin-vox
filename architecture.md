# Andırın VOX — Mimari ve Tasarım

Andırın VOX Android odaklı bir saha iletişim uygulamasıdır. Varsayılan iletişim yolu WSS üzerinden internet paket rölesidir; isteğe bağlı LAN UDP multicast ve Otomatik Hibrit alternatif olarak kalır. Dört sekme `Telsiz`, `Arazi`, `Mesajlar` ve `Ayarlar` olarak korunur. Web/Expo Go önizlemesi gerçek UDP, native mikrofon, arka plan servisi veya WAN saha kabulü sağlamaz.

## Tasarım sistemi

Uygulama koyu saha paneli ile ölçüm HUD'ını birleştirir. Eylem ve durum metni renk, ikon ve şekille birlikte gösterilir. Cyan bağlantı/eylem, lime hazır, green alım, coral yayın/hata, amber meşgul/belirsiz durum içindir. Telemetri yoksa `—` görünür. Uzun açıklamalar kısa durum etiketi ve bilgi modalına taşınır.

Renk, tipografi, aralık, geometri ve durum tokenlarının kanonik kaynağı [`docs/design-system.md`](docs/design-system.md) dosyasıdır. Ekranların bileşen ve veri akışı [`docs/screen-architecture.md`](docs/screen-architecture.md) içinde açıklanır.

## Uygulama katmanları

1. `app/(tabs)/*` dört ekranı ve tab rozetini içerir.
2. `components/vox/field-chrome.tsx` tek satır HUD, bilgi modalı, durum rozeti, ses spektrumu ve sayaç halkasını sağlar.
3. `components/vox/ui.tsx` ortak ekran, kart, düğme ve toast bileşenlerini sunar; ekranlar güvenli alan insetlerini kullanır.
4. `components/vox/ActiveStations.tsx` Telsiz ve Mesajlar'da yalnız native servisten gelen aktif HMAC doğrulanmış istasyon listesini gösterir.
5. `lib/radio-context.tsx` ayarları, SecureStore anahtarını, internet/ağ telemetrisini, bağlantı/yeniden bağlanma/PTT/mesaj/konum durumunu ve native istasyon telemetrisini bir araya getirir. Yerel soketin açılması tek başına eş bağlantısı değildir: mesaj/konum/PTT ve yeşil bağlantı göstergesi için en az bir güncel, HMAC doğrulanmış istasyon heartbeat'i gerekir.
6. `src/core-protocol` TypeScript paket kodlama/çözme, HMAC, AES-GCM, konum/metin yükleri ve tekrar penceresi araçlarını içerir.
7. `src/ptt` demo ve testlerde kullanılan PTT durum makinesidir.
8. `modules/vox-radio/src` Expo Modules sözleşmesidir. `modules/vox-radio/android` Kotlin protokolü, UDP LAN taşıması, WSS internet paket rölesi, native Opus, ses I/O ve foreground servisini içerir.
9. Tek seferlik konum `expo-location` ile foreground'da okunur. Canlı paylaşım ayrı, varsayılanı kapalı bir native opt-in'dir. Uygulama arka plan konum izni talep etmez.
10. `VoxRadioModule` `registerDefaultNetworkCallback` ile varsayılan ağın türünü, `NET_CAPABILITY_VALIDATED` internet doğrulanmasını, ölçümlülüğü, Android Data Saver durumunu ve raporlanabilen uygulama arka plan kısıtını izler. Bu native ağ raporu tek başına per-app mobil veri engelini tüm OEM'lerde teşhis ettiği iddiasında değildir.

## WAN paket rölesi ve hibrit taşıma

LAN taşıması `UdpRadioTransport` ve mevcut v2/v3 radyo paketlerini değiştirmeden kullanır. WAN önce signaling WebSocket'i üzerinde ikili frame rölesini dener; WSS aktif ağda proxy'siz retry sonrasında da geçici reset/timeout alırsa aynı API origin'inde HTTPS `/api/wan-relay` uzun yoklamasına geçer. Oda kimliği `HMAC-SHA256(channelKey, "andirinvox-room-v1|group|port|channel")` bağlamından, oda proof'u farklı v1 bağlamından türetilir. Ham kanal anahtarı HTTP/signaling/röle sunucusuna gönderilmez.

WSS `/api/wan-signaling` ve HTTPS polling adapter'ı aynı `WanRoomRegistry`/process-local odaya katılır; iki yöndeki peer yaşam döngüsü ve opak ikili paket fan-out'u ortak kalır. HTTPS join, oda proof hash'ini doğrular ve kısa ömürlü rastgele session token döndürür; sonraki isteklerde token yalnız `Authorization` başlığında taşınır ve sunucuda yalnız hash'i tutulur. Polling en fazla 1.200 baytlık binary frame'leri küçük batch'ler hâlinde taşır; tek bekleyen poll, sınırlı istek/byte hızı, en çok sekiz peer ve session başına sınırlı/yaşlandırılan bellek kuyruğu vardır. Bu, kalıcı store-and-forward değildir: session/queue restartta kaybolur, leave/expiry'de temizlenir ve bağlantısı kopmuş peer'e teslimat garantisi vermez. Sunucu AES-GCM/HMAC paketlerini çözmez veya mesaj/konum saklamaz.

Oda/peer state'i her iki transport'ta tek backend process'inde geçicidir; restart veya ölçekli çok instance ortamında süreklilik garantisi yoktur. Android `ConnectivityManager.NetworkCallback` kayıt öncesi aktif ağı alır, WebSocket'i aynı ağın soket fabrikası/DNS'iyle başlatır ve resette bir defa `Proxy.NO_PROXY` ile retry eder. Uygun geçici WSS hataları devam ederse HTTPS poller aynı Android ağında açılır; gerçek varsayılan ağ değişiminde polling state'i temizlenir ve yeni ağda WSS yeniden denenir. Her join denemesi yeni geçici peer ID kullanır. WSS open, HTTPS session join veya peer listesi tek başına PTT readiness değildir: native servis mevcut E2EE paket/heartbeat yolunda en az bir HMAC doğrulanmış istasyon gerektirir. Diagnostics yalnız sabit safe transport/error kodları ve aşamaları gösterir; proof/token, ham exception, IP, URL path/query veya mesaj içermez.

HTTPS polling WSS'ye göre daha fazla request, gecikme ve pil/veri maliyeti yaratabilir; yalnız WebSocket yolu başarısızsa kullanılır. Kullanılan transport ve ağ aşaması kullanıcıya açıklanır. Standalone release kalıcı backend origin'ini, Expo Go/Preview ise aktif preview origin'ini kullanmayı sürdürür; gerçek şebeke uyumu ve PTT gecikmesi fiziksel cihaz/operatör testine tabidir.

WAN audio codec'i gerçek native Concentus Opus 16 kHz mono, 20 ms hedefiyle kullanılır. LAN codec'i ham PCM16 olarak değişmeden kalır. Hibrit aynı mantıksal audio frame'i LAN'a PCM16, WAN rölesine Opus olarak kodlar; paket HMAC/replay doğrulaması peer'de yapılır. AudioRecord'dan dönen kısa okuma parçaları 640 bayta sıfırla doldurulmaz; frame accumulator yalnız tam 20 ms PCM üretir. AudioTrack her frame'in tamamını yazana dek kalan baytları yazar ve playout ayrı executor'da yürür; heartbeat ve PTT timeout beklemez. RX ve TX aynı Android `MODE_IN_COMMUNICATION` ses oturumunu kullanır; varsa kablolu/Bluetooth iletişim aygıtı, yoksa hoparlör seçilir ve önceki cihaz/mod oturum bitince geri yüklenir. Bir yol ayakta diğerinin kaybı varsa yalnız çalışan yol kullanılabilir olarak gösterilir. PTT'nin gerçek ses kalitesi Android build ve cihaz/ağ testleri tamamlanmadan kanıtlanmış sayılmaz.

## Paket protokolü

Bütün çok baytlı alanlar big-endian'dir. LAN UDP datagramı ve WAN relay frame'i dış HMAC etiketi dahil en çok 1.200 bayttır. Başlık 20 bayttır.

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

Şifreleme kapalıyken v2 payload'ı açık taşır; dış HMAC bütünlük denetimi yapar, gizlilik sağlamaz. Şifreleme açıkken v3 kullanılır. AES‑256 anahtarı `SHA‑256(kanal anahtarı)` ile türetilir; payload rastgele 12 bayt nonce, AES-GCM ciphertext ve 16 bayt etiketi içerir. WAN/HYBRID şifreleme kapalıysa reddedilir. Ağ rölesi radyo paketlerini yorumlamadan kopyalar.

`LOCATION` ve `LIVE_LOCATION` yükü 24 bayttır: enlem double, boylam double, doğruluk float (`-1` bilinmiyor), rakım float (NaN bilinmiyor). `TEXT` 1–512 UTF‑8 bayttır; arayüz mesajı 180 karakterle sınırlar.

Ses çerçevesi 16 kHz mono PCM16, 20 ms ve 640 bayttır. LAN'da PCM16 (yaklaşık 256 kbit/s ham örnek hızı), WAN'da gerçek native Opus yaklaşık 20 kbit/s hedefiyle taşınır. Hibrit her taşıma için bu iki biçimi kullanır.

Kanal anahtarı bütün eşlerde ortaktır. İstasyon kimliği tek başına kriptografik kimlik kanıtı değildir; anahtarı bilen biri başka kimlik kullanabilir. Anahtar rotasyonu, istasyon başına anahtar ve ileri gizlilik yoktur. QR/yapılandırma kodu kanal anahtarını düz metin içerir.

## Android servis ve telemetri

`ACTION_START` foreground servisini başlatır. PTT yayını 30 saniyelik native zaman aşımıyla kesilir. Serbest bırakma/hata yolları ses yakalama, ses efektleri, audio focus, multicast kilidi ve CPU kilidini bırakır. RX sırasında audio focus/route alınamazsa veya aktif `AudioTrack` çalma hatası verirse signaling ve radyo oturumu korunur; kullanıcıya uyarı verilir ve playback 1,5 saniyelik aralıkla yeniden denenir. Android 12+ route seçiminde `setCommunicationDevice` sonucu ve AudioTrack'in raporladığı gerçek çıkış aygıtı karşılaştırılır; uyumsuzsa yerleşik hoparlör denenir. Android 12 öncesinde kablolu çıkış veya zaten etkin SCO yolu tercih edilir; AudioTrack rotası doğrulanamazsa yerleşik hoparlör denenir. Başarılı kurulumdan önceki iletişim cihazı/speakerphone ve audio mode saklanır ve oturum bitiminde geri yüklenir. CPU WakeLock uzun süreli ekran-kapalı davranışı için cihazda ayrıca sınanmalıdır.

Ses seviyesi AudioRecord PCM16 RMS değerinden dBFS hesaplanarak en fazla saniyede 10 kez gönderilir. AEC/NS/AGC alanları Android efektlerinin gerçek etkin durumudur. İlk olay gelene kadar UI değeri ölçülmüyor gösterir.

Her istasyon iki saniyede bir HEARTBEAT yoklaması yollar. Eş yanıtından RTT ölçülür. Son HMAC doğrulanmış geçerli paketten sekiz saniye sonra istasyon aktif listeden düşer. Bu eş durumu yalnız çevrimiçi anda taşınır; geçmiş/presence veritabanında tutulmaz.

## Harita ve konum

Harita OpenTopoMap raster karolarını çevrimiçi yükler. Varsayılan merkez Andırın'dır (37.57639, 36.35056). Canlı pinler yalnız aktif HMAC doğrulanmış peer'lerin son 15 saniyede alınmış konumlarını render eder. Canlı konum geçici telemetri olup mesaj/unread akışına girmez. Karolar çevrimdışı indirilmez ve çevrimdışı harita garantisi yoktur.

## WAN aktif ağ bağlama ve hata sınıflandırma

Android WAN WebSocket istemcisi `ConnectivityManager.activeNetwork` ile bildirilen aktif `Network.socketFactory` ve o ağa özgü DNS çözümlemesini kullanır. Kayıt sonrası aynı ağı bildiren ilk callback bağlantı geçişi sayılmaz; gerçek ağ değişiminde eski socket/client kapatılır ve yeni ağ için istemci oluşturulur. Özel Android ağ soket fabrikasıyla OkHttp sistem proxy seçiminin çakışabileceğine ilişkin OkHttp issue #3736 örneğine dayanarak, aktif ağ üzerinden ilk deneme `CONNECTION_RESET` alırsa aynı Android ağına sabitli `Proxy.NO_PROXY` istemcisiyle bir kez daha denenir; sonra normal exponential backoff sürer. Bu olası rota uyumsuzluğuna karşı fallback’tir, operatörün resetin kaynağı olduğunu kanıtlamaz. Durum paneli aktif ağ, aktif ağ/doğrudan proxy’siz rota veya sistem varsayılanı ayrımını gösterir. Socket/DNS/TLS/route/refused/reset/timeout nedenleri yalnız sabit `errorCode`, `errorClass` ve güvenli kısa metinle gösterilir; ham exception mesajı, URL, IP ya da header tanılamaya/loga aktarılmaz. `ACTIVE_NETWORK` binding yalnız Android ağ nesnesine yönlendirmeyi kanıtlar, mobil operatörün endpoint erişimini değil.

## Doğrulama ve sınırlar

TypeScript kontrolü, Vitest, lint, Expo bağımlılık denetimi ve yerel HTTP/WSS relay testleri kaynak kodu ile handler davranışını doğrular; canlı deployment veya gerçek cihaz değildir. Kotlin/JUnit, CI APK derlemesi ve APK manifest doğrulaması native kod/artefaktı denetler fakat mobil operatör erişimini, farklı ağlar arası paket aktarımını ya da PTT ses kalitesini kanıtlamaz. Aynı Wi‑Fi, Wi‑Fi+mobil, iki ayrı mobil ağ, geçiş/kesinti, mesaj/konum/presence ve gerçek native Opus PTT saha testleri ayrıca gereklidir. Mevcut backend değişikliği yayımlanabilir; ücretli sunucu/servis başlatılmaz.
