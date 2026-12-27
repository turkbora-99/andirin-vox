# Andırın VOX — Ürün Gereksinimleri

## Ürün amacı

Andırın VOX Android odaklı PTT, kısa metin ve kullanıcının isteğiyle konum paylaşımı sunar. Varsayılan iletişim yolu WAN/internet rölesidir; iki istasyonun aynı Wi‑Fi, modem, hotspot veya yerel IP'de olması gerekmez. İsteğe bağlı LAN modu yalnız mevcut UDP multicast'i yerel alternatif olarak kullanır; Otomatik Hibrit iki yolu birlikte dener. Uygulama kritik/yaşam güvenliği iletişimi için sertifikalı telsiz değildir.

Dört sekme `Telsiz`, `Arazi`, `Mesajlar` ve `Ayarlar` olarak kalır. Koyu saha arayüzünde durumlar yazı, renk ve ikonla ayrılır. Safe-area ve status bar çakışmaları engellenir. Her sekmenin üst HUD'ı tek satır çağrı kimliği, kanal rozeti, bağlantı LED'i ve bilgi eylemi içerir.

## Telsiz

- Büyük PTT alanı basılı-tut davranışını kullanır. İsteğe bağlı kilit mandalı görünür ve kullanıcı tarafından elle bırakılabilir.
- Native Android servisi en çok 30 saniyelik sürekli yayından sonra PTT'yi otomatik keser. UI sayacı/progress halkası aynı sınırı görünür kılar.
- TX/RX/meşgul/boşta durumları ayrı kontrastla gösterilir. Son konuşmacı son anons sonrasında ekranda kalır.
- VU dBFS, AEC/NS/AGC ve codec/bitrate yalnızca native ses telemetrisi varsa gösterilir. LAN ses yolu 16 kHz mono PCM16, 20 ms/640 bayt ve yaklaşık 256 kbit/s ham örnek hızını korur. WAN için Opus 16 kHz mono, 20 ms ve yaklaşık 20 kbit/s hedeflenir; yalnız native codec ile paket rölesi hazır olduğunda kullanılır. Android AudioRecord kısa okumaları sıfırla doldurulmaz; tam 20 ms PCM çerçevesi biriktirilir. RX/TX sırasında Android iletişim modu ve mevcut ses rotası yönetilir; Android 12+ cihaz seçimi ve AudioTrack'in raporladığı gerçek çıkış rotası karşılaştırılır, eski sürümlerde de AudioTrack rotası doğrulanamazsa hoparlör fallback'i denenir. İş bitince önceki ses modu/rotası geri yüklenir. RX ses odağı/rota alınamazsa veya aktif çalma kesilirse radyo/ağ oturumu kapatılmaz; ses aralıklı yeniden denenir ve kullanıcıya uyarı verilir. Eski Android sürümlerinde yeni bir Bluetooth SCO rotası doğrulanmış gibi sunulmaz.
- Aktif cihaz listesi Telsiz ve Mesajlar ekranlarında aynı ortak bileşenle sunulur. Yalnızca ortak anahtarla HMAC doğrulaması yapılmış ve son 8 saniye içinde geçerli trafik/heartbeat gözlenmiş istasyonlar listelenir. RTT yalnız heartbeat yanıtı veren eşlerde ölçülür.
- Android ağ durumu Wi‑Fi, mobil veri, diğer/ VPN, doğrulanmış internet yok ve bilinmiyor hallerini ayırt eder. Veri Tasarrufu, ölçümlü ağ ve Android arka plan kısıtları ayrı uyarılır; sistemin vermediği per-app veri engeli tespit edilmiş gibi sunulmaz.
- WAN taşıması yok, yeniden bağlanıyor veya sunucu eski protokoldeyse PTT hazır gösterilmez. Preview/demo gerçek iletişim kanıtı değildir.

## Arazi

- Harita tab ve üst HUD arasındaki kullanılabilir yüksekliği kaplar. Yarı saydam yüzen kontroller zoom, katman bilgisi, koordinat ve harici açma/kopyalama sunar.
- Varsayılan merkez 37.57639, 36.35056 Andırın'dır. OpenTopoMap çevrimiçi raster karoları kullanır.
- Mesajla gönderilen tek seferlik konum ve canlı konum birbirinden ayrıdır. Canlı paylaşım varsayılan olarak kapalıdır; kullanıcı Arazi ekranında açıkça başlatır ve istediği an durdurur. Android yalnız kullanım sırasında konum izni ister; uygulama arka plan konum izni talep etmez. Kullanıcı görünür uygulama ekranındayken başlatılan konum foreground service'i devam eden Android bildirimiyle çalışır.
- Canlı peer pinleri yalnızca aynı anda aktif, HMAC doğrulanmış istasyon listesindeki eşlere aittir; eş etkinliğini kaybedince pin anında silinir. Eş aktif kalsa bile son konum alımının üzerinden 15 saniye geçerse pin geçici telemetri state'inden temizlenir. Canlı konum güncellemeleri mesaj geçmişi veya okunmamış sayacı oluşturmaz.
- Mesafe/kerteriz yalnızca mevcut fix ile seçilmiş paylaşılan pin birlikte varsa gösterilir. Cihaz heading'i veya çevrimdışı karo cache'i varsayılmaz.
- Çevrimdışı durumu açıkça `karolar indirilmedi / garanti yok` şeklinde gösterilir. Canlı paylaşım kapalıyken konum takibi yapılmaz.

## Mesajlar

- Hızlı taslaklar: `TAMAM`, `BEKLEMEDE`, `KONUMA GEÇ`, `ACİL DURUM`. Bir şablona dokunmak göndermez; taslağa yazar.
- Koordinat kartı harita uygulamasında açılabilir veya panoya kopyalanabilir. HMAC rozeti paket doğrulamasını belirtir.
- HMAC içerik gizliliği sağlamaz. WAN/HYBRID için AES-GCM zorunludur.
- Sekmede okunmamış mesaj sayacı gösterilir ve Mesajlar açılınca okunmuş olarak işaretlenir. Teslim alındısı ve sunucuda mesaj/konum saklama yoktur; çevrimdışıyken gönderilemeyen içerik teslim edilmiş gibi gösterilmez. Canlı konum telemetrisi mesaj/unread üretmez.
- Aktif cihaz paneli yalnızca doğrulanmış güncel istasyon telemetrisini gösterir.

## Ayarlar ve anahtar paylaşımı

- Yeni kurulumların varsayılan modu WAN'dır. Eksik/geçersiz kaydedilmiş mod WAN'a normalize edilir; kullanıcının açıkça seçip kaydettiği LAN modu korunur. V1 paylaşım kodu geriye uyum için LAN olarak içe aktarılır.
- LAN seçildiğinde kısa Wi‑Fi/hotspot yönergesi ve Android Wi‑Fi/Hotspot ayar kısayolu gösterilebilir; bu yönerge WAN bağlantısı için önkoşul değildir.
- Android ağ paneli internetin doğrulanma durumunu, aktif ağ türünü, ölçümlü bağlantıyı, Data Saver ve sistemin raporlayabildiği arka plan kısıtlarını gösterir. Mobil veri/arka plan kısıtlarında uygulama ayarlarına yönlendirme bulunur.
- İstasyon adı/ID, multicast grubu, UDP portu, kanal ve ortak anahtar ayarlanır. Multicast grup/port yalnız LAN ya da Hibrit'in yerel ayağında kullanılır; WAN paket rölesine yerel IP, UDP multicast veya grup/port gerekmez.
- Kanal anahtarı UTF‑8 bayt sayısını ve bu telefonda kaydedilip kaydedilmediğini açıkça gösterir. Kullanıcı isterse OS kriptografik rastgele kaynağıyla 32 baytlık anahtar üretir.
- Kanal anahtarı Android'de SecureStore/Keystore desteğiyle saklanır. Web önizlemesi anahtarı yalnız bellekte tutar.
- QR/kopyalama kodu ağ modu dâhil kanal ayarlarını içerir; açık anahtar barındırdığından yalnızca güvenilir yoldan paylaşılır. İçe aktarmadan sonra ayrıca kaydetmek gerekir.
- İsteğe bağlı AES-GCM LAN modunda bütün istasyonlarda aynı kipte etkinleştirilmelidir. WAN/HYBRID'de AES-GCM zorunludur.

## Ağ modları ve internet rölesi

- `WAN` ana moddur. Android istemci, mevcut backend'in WSS `/api/wan-signaling` uç noktasına bağlanır. Oda proof'u ham kanal anahtarından ayrı bir HMAC bağlamından türetilir. Eşler AES-GCM/HMAC radyo paketlerini WSS ikili rölesi üzerinden alır; sunucu paket içeriğini çözmez, kaydetmez veya store-and-forward yapmaz. PTT Opus ses paketleri de aynı native yolda taşınır.
- Standalone Android release, geçici Manus Session Preview hostunu değil kalıcı uygulama backend origin'ini kullanır. Expo Go/geliştirme ve Web Preview aktif preview origin'ini kullanmayı sürdürür. WSS HTTP el sıkışma retleri, sıradan geçici ağ kopmalarından ayrıştırılarak kullanıcıya açıklanır.
- Sunucu binary relay yeteneğini kabul yanıtında açıkça ilan etmelidir. Eski yayın yanıtı bu desteği bildirmez; istemci oturumu hazır göstermez ve güncel backend gerektiğini bildirir.
- Röle yalnız doğrulanmış odaya katılmış eşler arasında çalışır; paket boyutu, oda eş sayısı, IP/soket el sıkışması ve ikili paket/saniye-bayt hızları sınırlıdır. Mesaj/konum/presence/audio aynı E2EE radio-packet formatında taşınır. Sunucuda mesaj/konum/istasyon geçmişi tutulmaz.
- Oda ve peer state'i process-local/tek backend instance'dır. Backend yeniden başladığında geçici oturumlar kaybolur; HA, kuyruk veya kesinti garantisi yoktur. Canlı PTT gecikmesi ve bant genişliği cihaz/şebeke/backend kabul testleri gerektirir.
- WSS bağlantısı kopunca exponential backoff ile otomatik yeniden katılım yapılır. Android istemci aktif `Network.socketFactory` ve aynı ağın DNS çözümlemesine bağlanır. Aktif ağla sabitlenmiş ilk WebSocket denemesi `CONNECTION_RESET` alırsa OkHttp sistem proxy seçimiyle ağ soketi arasında olası uyumsuzluğu gidermek için aynı ağ üzerinde `Proxy.NO_PROXY` ile tek doğrudan retry yapılır; sonrasında exponential backoff sürer. Bu fallback mobil operatörün reset kaynağı olduğuna dair kesin teşhis değildir. Varsayılan ağın mevcut halini bildiren ilk `onAvailable` callback'i bağlantı geçişi sayılmaz; gerçek ağ geçişinde eski istemci/soket kapatılır ve yeni aktif ağa göre yeniden kurulur. Her join denemesi yeni geçici relay peer ID kullanır; eski soket temizliği sırasında `peer_exists` gelirse güncel ID ile yeniden denenir. WebSocket'in açılması veya signaling odasına katılmak tek başına radyo eşinin hazır olduğu anlamına gelmez: yalnız HMAC doğrulamalı istasyon heartbeat'i sonrası Telsiz/PTT, mesaj ve konum hazır olur. Ağ aşaması ve doğrulanmış eş sayısı ayrı gösterilir.
- Ayarlar'dan kopyalanan WAN tanılaması yalnız UTC zaman, uygulama sürümü, mod, ağ türü, bağlantı aşaması, allowlist’teki exception sınıfı, aktif ağ binding durumu, HTTP/close/error kodu, retry sayısı, relay ve doğrulanmış eş sayıları, API origin'i ve `group:port:channel` kapsamını içerir. Ortak anahtar, QR, oda kimliği/proof'u, ham exception mesajı, IP, URL path/query veya mesaj içeriği tanılamaya alınmaz.
- LAN yalnız yerel UDP multicast alternatifidir; Hibrit'te WAN ayağının başarısız olması “internet bağlı” olarak gösterilmez.
- Hiçbir ücretli sunucu/servis kullanıcı onayı olmadan başlatılmaz; bu çalışma canlı backend'i yayımlamaz.

## Protokol ve güvenlik

Varsayılan LAN grubu `239.255.42.1`, UDP portu `42190`'dur. LAN UDP datagramı dış HMAC etiketi dahil en çok 1.200 bayttır. Şifreleme kapalıyken v2 HMAC'li açık paket, açıkken v3 AES-256-GCM + dış HMAC paket kullanılır. WAN/HYBRID'de AES-GCM zorunludur. Sunucu/röle yalnız opaque radyo paketlerini taşır. HMAC ortak anahtarı bilen katılımcıdan gelen bütünlüğü doğrular; tek başına şifreleme veya güçlü istasyon kimliği sağlamaz. Anahtar rotasyonu/per-station key/ileri gizlilik yoktur.

## Doğrulama ve açık sınırlar

- `pnpm check`, `pnpm test`, `pnpm lint` ve `pnpm exec expo install --check` proje içi doğrulamalardır. Yerel HTTP/WebSocket röle testleri yalnız uygulama protokolü ve backend handler davranışını kanıtlar; canlı yayın veya gerçek cihaz kanıtı değildir.
- Kotlin/JUnit derlemesi, özel APK, iki telefon ve mobil ağ kabul senaryoları bu Sandbox'ta çalıştırılamaz. Başarılı olduğu iddia edilmez.
- İstenen saha testleri: aynı Wi‑Fi, Wi‑Fi+mobil, iki ayrı mobil ağ, Wi‑Fi→mobil geçişi, geçici internet kesintisi ve farklı ağlarda mesaj/konum/presence; ayrıca canlı native PTT ses kalitesi/latency.
- Ağ türü/Data Saver algısı, uygulama ayarlarına sıçrama, ekran kilidi, OEM pil/veri politikaları, canlı konum ve ses efektleri gerçek Android cihazlarda doğrulanmalıdır.
- Uygulama yaşam güvenliği sertifikalı telsiz değildir.
- WSS bağlantısı kopunca exponential backoff ile otomatik yeniden katılım yapılır. Android istemci aktif `Network.socketFactory` ve aynı ağın DNS çözümlemesine bağlanır. Aktif ağla sabitlenmiş ilk WebSocket denemesi `CONNECTION_RESET` alırsa OkHttp sistem proxy seçimiyle ağ soketi arasında olası uyumsuzluğu gidermek için aynı ağ üzerinde `Proxy.NO_PROXY` ile tek doğrudan retry yapılır; sonrasında exponential backoff sürer. Bu fallback mobil operatörün reset kaynağı olduğuna dair kesin teşhis değildir. Varsayılan ağın mevcut halini bildiren ilk `onAvailable` callback'i bağlantı geçişi sayılmaz; gerçek ağ geçişinde eski istemci/soket kapatılır ve yeni aktif ağa göre yeniden kurulur. Her join denemesi yeni geçici relay peer ID kullanır; eski soket temizliği sırasında `peer_exists` gelirse güncel ID ile yeniden denenir. WebSocket'in açılması veya signaling odasına katılmak tek başına radyo eşinin hazır olduğu anlamına gelmez: yalnız HMAC doğrulamalı istasyon heartbeat'i sonrası Telsiz/PTT, mesaj ve konum hazır olur. Ağ aşaması ve doğrulanmış eş sayısı ayrı gösterilir.
