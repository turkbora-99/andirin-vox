# Andırın VOX — Ürün Gereksinimleri

## Ürün amacı

Andırın VOX Android odaklı PTT, kısa metin ve kullanıcının isteğiyle konum paylaşımı sunar. LAN modu mevcut Wi‑Fi/hotspot UDP multicast yolunu korur; WAN modu mobil veri dâhil WebRTC DataChannel üzerinden çalışır; Otomatik Hibrit iki yolu eşzamanlı kullanır ve kopya paketleri tekrar penceresiyle ayıklar. Uygulama kritik/yaşam güvenliği iletişimi için sertifikalı telsiz değildir.

Dört sekme `Telsiz`, `Arazi`, `Mesajlar` ve `Ayarlar` olarak kalır. Koyu saha arayüzünde durumlar yazı, renk ve ikonla ayrılır. Safe-area ve status bar çakışmaları engellenir. Her sekmenin üst HUD'ı tek satır çağrı kimliği, kanal rozeti, bağlantı LED'i ve bilgi eylemi içerir.

## Telsiz

- Büyük PTT alanı basılı-tut davranışını kullanır. İsteğe bağlı kilit mandalı görünür ve kullanıcı tarafından elle bırakılabilir.
- Native Android servisi en çok 30 saniyelik sürekli yayından sonra PTT'yi otomatik keser. UI sayacı/progress halkası aynı sınırı görünür kılar.
- TX/RX/meşgul/boşta durumları ayrı kontrastla gösterilir. Son konuşmacı son anons sonrasında ekranda kalır.
- VU dBFS, AEC/NS/AGC ve codec/bitrate yalnızca native ses telemetrisi varsa gösterilir. LAN ses yolu 16 kHz mono PCM16, 20 ms/640 bayt ve yaklaşık 256 kbit/s ham örnek hızını korur. WAN için Opus 16 kHz mono, 20 ms ve yaklaşık 20 kbit/s hedeflenir; yalnız codec eşleşmesi doğrulanmış WAN peer'leriyle kullanılır.
- Aktif cihaz listesi Telsiz ve Mesajlar ekranlarında aynı ortak bileşenle sunulur. Yalnızca ortak anahtarla HMAC doğrulaması yapılmış ve son 8 saniye içinde geçerli trafik/heartbeat gözlenmiş istasyonlar listelenir. RTT yalnız heartbeat yanıtı veren uyumlu eşlerde ölçülür; AP isolation/multicast durumu `Doğrulanmadı` gösterilir.
- Wi‑Fi/hotspot yokluğu, yerel radyo servisinin hazır olması ve doğrulanmış eş bulunması birbirinden ayrı durumlar olarak gösterilir. Yerel servis hazır olması veya Wi‑Fi bağlantısı tek başına eş bulunduğu anlamına gelmez.

## Arazi

- Harita tab ve üst HUD arasındaki kullanılabilir yüksekliği kaplar. Yarı saydam yüzen kontroller zoom, katman bilgisi, koordinat ve harici açma/kopyalama sunar.
- Varsayılan merkez 37.57639, 36.35056 Andırın'dır. OpenTopoMap çevrimiçi raster karoları kullanır.
- Mesajla gönderilen tek seferlik konum ve canlı konum birbirinden ayrıdır. Canlı paylaşım varsayılan olarak kapalıdır; kullanıcı Arazi ekranında açıkça başlatır ve istediği an durdurur. Android yalnız kullanım sırasında konum izni ister; uygulama arka plan konum izni talep etmez. Kullanıcı görünür uygulama ekranındayken başlatılan konum foreground service'i devam eden Android bildirimiyle çalışır ve uygulama arka plana geçse de paylaşım kullanıcı durdurana veya radyo oturumu kapanana kadar sürebilir.
- Canlı peer pinleri yalnızca aynı anda aktif, HMAC doğrulanmış istasyon listesindeki eşlere aittir; eş etkinliğini kaybedince pin anında silinir. Eş aktif kalsa bile son konum alımının üzerinden 15 saniye geçerse pin geçici telemetri state'inden temizlenir; bu, konum bildirimi kesildiğinde eski konumu canlıymış gibi göstermemek için ürünün başlangıç tazelik eşiğidir. Canlı konum güncellemeleri mesaj geçmişi veya okunmamış sayacı oluşturmaz. Kendi konum işareti yalnızca foreground fix veya opt-in canlı konum olaylarından beslenir; doğruluk halkası ölçülen doğruluğu temsil eder.
- Mesafe/kerteriz yalnızca mevcut fix ile seçilmiş paylaşılan pin birlikte varsa gösterilir. Cihaz heading'i veya çevrimdışı karo cache'i varsayılmaz.
- Çevrimdışı durumu açıkça `karolar indirilmedi / garanti yok` şeklinde gösterilir. Canlı paylaşım kapalıyken konum takibi yapılmaz; açıkken görünür foreground-service bildirimiyle opt-in güncellemeler gönderilir.

## Mesajlar

- Hızlı taslaklar: `TAMAM`, `BEKLEMEDE`, `KONUMA GEÇ`, `ACİL DURUM`. Bir şablona dokunmak göndermez; taslağa yazar.
- Koordinat kartı harita uygulamasında açılabilir veya panoya kopyalanabilir. HMAC rozeti paket doğrulamasını belirtir.
- HMAC içerik gizliliği sağlamaz. AES-GCM yalnızca Ayarlar'da açılmışsa kullanılır.
- Sekmede okunmamış mesaj sayacı gösterilir ve Mesajlar açılınca okunmuş olarak işaretlenir. Teslim alındısı üretilmez. Canlı konum telemetrisi mesaj/unread üretmez.
- Aktif cihaz paneli, mesajlardan bağımsız olarak yalnızca doğrulanmış güncel istasyon telemetrisini gösterir.

## Ayarlar ve anahtar paylaşımı

- Ayarlar, iki telefonu aynı Wi‑Fi veya telefon erişim noktasına bağlamak için kısa yönerge ve Android Wi‑Fi/Hotspot sistem ayarlarına kısayol sunar. Üretici yazılımı doğrudan Hotspot ekranını açmazsa genel Android Ayarları'na düşer.
- Erişim noktasındaki istemci/AP yalıtımı yerel paketleri engelleyebilir. Uygulama bunu otomatik açmaz ve ağda konuşmayı garanti etmez.
- İstasyon adı/ID, multicast grubu, UDP portu, kanal ve ortak anahtar ayarlanır. UI kanal aralığı 1–8; wire protokol 1–15'tir. ID 1–32 UTF‑8 bayt, anahtar en az 32 UTF‑8 bayt olmalıdır.
- Kanal anahtarı alanı UTF‑8 bayt sayısını ve bu telefonda kaydedilip kaydedilmediğini açıkça gösterir. Kullanıcı isterse OS kriptografik rastgele kaynağıyla 32 baytlık anahtar üretir; sabit varsayılan veya `Math.random` kullanılmaz.
- Kanal anahtarı Android'de SecureStore/Keystore desteğiyle saklanır. Web önizlemesi anahtarı yalnız bellekte tutar.
- İlk telefonda kaydedilen grup/port/kanal/anahtar/şifreleme yapılandırması kopyalama veya QR ile aktarılır; alıcı telefonda içe aktarma sonrasında ayrıca kaydetmek gerekir. Kod/QR gizli anahtarı açık içerdiğinden yalnızca güvenilir yoldan paylaşılır.
- UI, yerel Android servisinin/multicast soketinin hazır olmasını eş istasyon bulunmasından ayrı gösterir. Eş sayısı yalnızca doğrulanmış HEARTBEAT telemetrisine dayanır; görünmeyen eş için ayar eşleşmesi ve multicast/AP engeli kısa biçimde açıklanır.
- İsteğe bağlı AES-GCM bütün istasyonlarda aynı kipte etkinleştirilmelidir. Kıp uyuşmazlığında paketler okunmaz.
- QR/kopyalama kodu kanal, grup, port, anahtar ve şifreleme kipini içerir. Anahtar görüntüde ve JSON'da açıkça görünür; kod yalnız güvenilir kişilerle paylaşılır.
- Multicast/AP isolation için otomatik doğrulama yapılmaz. Aktif eş sayısı yalnız gerçek native telemetri verisinden gösterilir ve eksik olabilir.

## Ağ modları ve WAN taşıması

- LAN (Multicast) yalnız mevcut UDP multicast taşımasını kullanır; WAN eklemesi bu modu, paket biçimini veya hotspot yönergelerini değiştirmez.
- Mobil Veri (Röle/WebRTC) WSS signaling ile SDP/ICE değiştirir; medya/ses, metin ve konum uygulama paketleri WebRTC DataChannel üzerinden gider. CGNAT altında eşler arası yol kurulamazsa ICE/TURN rölesi gerekir; TURN olmadan CGNAT bağlantısı garanti edilmez.
- Otomatik Hibrit LAN UDP ile WAN DataChannel'i aynı anda dener. Aynı oturum/sıra numaralı ses paketi LAN'a mevcut uyumlu PCM16 biçiminde, WAN'a Opus biçiminde taşınır; mesaj/konum/kontrol paketleri iki yolda aynı biçimdedir. Her iki bağlantıda da uygulama katmanı AES-GCM + HMAC doğrulaması zorunludur; kopya paketler mevcut replay penceresiyle elenir. Bir yolun hatası diğer yolu kapatmamalıdır. Tek yol ayaktaysa kullanılabilir yol gösterilir; hiçbir yol yoksa oturum hazır gösterilmez.
- WAN ve Hibrit için AES-GCM kapalıyken oturum başlatılmaz. Ham kanal anahtarı hiçbir signaling, TURN veya başka HTTP endpoint'ine gönderilmez. Room ID ve room proof anahtardan ayrı HMAC bağlamlarıyla türetilir; relay uygulama payload'ını çözemez.
- WAN DataChannel codec uyumu doğrulanmadan Opus ses çerçevesi gönderilmez. Ağ değişiminde WebRTC ICE restart denenir; başarısızlık bağlantı durumunda görünür kalır ve sahte çevrimiçi duruma çevrilmez.
- Signaling odaları geçici/process-local'dir. Self-host kurulumunda TLS, TURN kota/bant genişliği sınırları, IP hız sınırları, secret rotasyonu ve tek backend instance şartları dağıtım dokümanında açıklanmalıdır. Hiçbir ücretli sunucu/servis kullanıcı onayı olmadan başlatılmaz.

## Protokol ve güvenlik

Varsayılan grup `239.255.42.1`, UDP portu `42190`'dur. Paket sınırı dış HMAC etiketi dahil 1.200 bayttır. Şifreleme kapalıyken v2 HMAC'li açık paket, açıkken v3 AES-256-GCM + dış HMAC paket kullanılır. Şifreli payload 12 bayt nonce, ciphertext ve 16 bayt GCM etiketi içerir. Ayrıntılar `architecture.md` içindedir.

HMAC ortak anahtarı bilen bir katılımcıdan gelen paket bütünlüğünü doğrular; tek başına şifreleme veya güçlü istasyon kimliği sağlamaz. Ortak anahtarı bilen bir katılımcı başka ID kullanabilir. Anahtar rotasyonu, per-station key, ileri gizlilik, kalıcı replay defteri ve timestamp yaş reddi yoktur. İstemciler v2/v3 ayarında uyumlu olmalıdır.

Sıra sayacı her paket türü ve oturum için ayrı unsigned 32 bit sayaçtır. Android alıcısı replay doğrulamasını bellekteki kayan pencereyle yapar; servis yeniden başlatılınca geçmiş sıfırlanır. Replay penceresi tek başına güvenlik garantisi değildir.

## Doğrulama ve açık sınırlar

- `pnpm check`, `pnpm test`, `pnpm lint` ve `pnpm exec expo install --check` proje içi doğrulamalardır.
- Kotlin/JUnit kaynak testleri bulunur. Bu çalışma ortamında Android SDK, Gradle/adb ve cihaz olmadığı için Kotlin derlemesi, JUnit çalıştırması ve saha kabulü yapılmış değildir.
- Özel Android build ve iki gerçek cihaz gereklidir. Web/Expo Go yalnız UI/demo davranışıdır. WAN, native taşıma, ICE/TURN, hibrit geçiş ve Opus entegrasyonu Android derlemesi ve iki ağdaki gerçek cihaz testi tamamlanmadan çalışır kabul edilmez.
- Multicast router/AP yalıtımı, ekran kilidi, OEM pil davranışı, ses seviyesi/efektler, konum izin akışı ve PTT cutoff gerçek cihazlarda test edilmelidir.
- Donanım PTT garantisi, teslim alındısı ve yaşam güvenliği sertifikası kapsam dışıdır. LAN ham PCM sözleşmesi korunur; WAN Opus ve TURN rölesi ayrı native/servis kabul testlerine tabidir.
