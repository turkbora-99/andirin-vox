# Andırın VOX — Android saha doğrulama formu

> **Test durumu: bu Sandbox'ta yürütülmedi.** Android SDK/Gradle/adb ve fiziksel cihaz yoktur. Aşağıdaki satırlar kabul adımlarıdır; sonuçları test etmeden işaretlemeyin. Uygulama yaşam güvenliği sertifikalı telsiz değildir.

## Hazırlık

| Alan | Kaydedilecek değer |
| --- | --- |
| Tarih / test sorumlusu | ______________________________ |
| Android cihaz A / model / sürüm | ______________________________ |
| Android cihaz B / model / sürüm | ______________________________ |
| Build / commit | ______________________________ |
| Wi‑Fi veya hotspot / bant | ______________________________ |
| Multicast / port / kanal | ______________________________ |
| Protokol kipi: v2 açık veya v3 AES-GCM | ______________________________ |
| Ağ yöneticisi izin/onayı | ______________________________ |

İki cihazı aynı Wi‑Fi veya hotspot'a bağlayın. Multicast erişimini ve AP/client isolation ayarını ağ yöneticisiyle doğrulayın; uygulama bu değerleri kendi başına tespit etmez. Her istasyonda aynı grup, port, kanal, ortak anahtar ve şifreleme kipini seçin. Gerçek anahtarı test günlüğüne yazmayın. v2, AES-GCM kapalı kiptir; v3 AES-GCM açık kiptir.

## Kabul adımları

| # | Kontrol | Beklenen sonuç | Sonuç / not |
| --- | --- | --- | --- |
| 1 | `modules/vox-radio` içeren özel Android build'i açın. | Native modül hazır görünür; açılış çökmez. | ☐ Geçti ☐ Kaldı |
| 2 | Mikrofon ve bildirim izinleri verin; konum iznini henüz vermeyin. | Oturum başlatılırken gereken izinler alınır; arka plan konum izni istenmez. | ☐ Geçti ☐ Kaldı |
| 3 | İki cihazda aynı v2/v3 kipi, kanal ayarları ve anahtarla oturum açın. | Foreground bildirim görünür; multicast alımı başlar. | ☐ Geçti ☐ Kaldı |
| 4 | Bir cihazda yalnız AES-GCM kipini değiştirin. | v2/v3 uyuşmazlığı paketleri çözülemez; eşler haberleşmez. Sonra aynı kipi geri yükleyin. | ☐ Geçti ☐ Kaldı |
| 5 | Her iki yönde basılı-tut PTT deneyin; en az bir kez kilit mandalını açıp elle bırakın. | Yayın/dinleme durumu doğru; normal bırakmada END gönderilir. PCM16 çerçevesi 640 bayt/20 ms'dir. | ☐ Geçti ☐ Kaldı |
| 6 | PTT kilidini açık tutarak kesintisiz yayını 30 saniyeyi geçirin. | Android foreground servis 30 saniye sınırında yayını keser; UI kilidi kapatır ve geri bildirim verir. | ☐ Geçti ☐ Kaldı |
| 7 | PTT ile konuşurken dBFS, AEC, NS, AGC ve codec alanlarını izleyin. | Native telemetri geldiyse dBFS ve efekt durumu görünür. Codec PCM16 ve ham bitrate yaklaşık 256 kbit/s olarak etiketlenir; Opus iddia edilmez. | ☐ Geçti ☐ Kaldı |
| 8 | İki istasyon açıkken aktif istasyon listesi ve RTT'yi izleyin; birini kapatın. | HEARTBEAT yanıt veren eş için RTT görünür; sekiz saniye sonra listeden düşer. Eski istemci/engellenen multicast RTT sağlamayabilir. | ☐ Geçti ☐ Kaldı |
| 9 | Türkçe kısa metin ve sınır değerine yakın metin gönderin. | UTF‑8 metin tek kez ulaşır; 180 karakter/512 bayt sınırı uygulanır. Teslim alındısı beklenmez. | ☐ Geçti ☐ Kaldı |
| 10 | Yanlış anahtar veya farklı kanal deneyip doğru değere dönün. | HMAC/kanal doğrulaması geçmeyen paketler işlenmez. | ☐ Geçti ☐ Kaldı |
| 11 | QR/kopyalama kodunu yalnız kontrollü ortamda üretip başka cihaza elle aktarın. | Kanal, grup, port, anahtar ve kip formu doldurur; otomatik bağlantı başlamaz. QR/gösterilen JSON'da anahtar okunabilir. | ☐ Geçti ☐ Kaldı |
| 12 | Yalnız Konum düğmesine basarak tek seferlik GPS izni verin. | Koordinat ve varsa doğruluk/rakım gösterilir/paylaşılır; arka plan takip yapılmaz. | ☐ Geçti ☐ Kaldı |
| 13 | Paylaşılan koordinat pinini seçin; kopyala/haritada aç ve mesafe/kerteriz gösterimini deneyin. | Kopyalama/açma koordinatı taşır. Mesafe/kerteriz, kendi fix'i ve seçili paylaşım birlikte varsa görünür. | ☐ Geçti ☐ Kaldı |
| 14 | İnternet açık ve kapalıyken harita karolarını inceleyin. | OpenTopoMap ve atıf görünür. Çevrimdışı karolar indirilmez; çevrimdışı harita garantisi yoktur. | ☐ Geçti ☐ Kaldı |
| 15 | Ekranı kilitleyip en az beş dakika ses alımı, PTT ve durdurma deneyin. | Foreground servis ve OEM pil davranışı kaydedilir; bildirimin/MulticastLock/wake lock'ın durumu not edilir. | ☐ Geçti ☐ Kaldı |
| 16 | Wi‑Fi'yi kapatın, oturumu durdurup tekrar açın; izinleri reddederek de deneyin. | Socket, kayıt/çalma, ses odağı, AudioManager modu ve wake lock bırakılır; hata görünür ve çökme olmaz. | ☐ Geçti ☐ Kaldı |

## Test kaydı

Her iki yönde PTT, metin, v2/v3 kip eşleşmesi, yanlış anahtar/kanal reddi, heartbeat, 30 saniye otomatik bırakma, kullanıcı eylemiyle konum, harita ve kaynak bırakma kontrollerini kaydedin. Cihaz modeli, Android sürümü, ağ/AP, paket kaybı, RTT, gecikme, pil ve başarısız adımları yazın. AP isolation ve multicast durumu ağ yöneticisi tarafından ayrıca doğrulanmalıdır.

Replay koruması bellekte ve sınırlıdır. Servis yeniden başlatılınca replay geçmişi sıfırlanır. Ses sıkıştırmasız PCM16'dır; gerçek Opus/JNI yoktur. Bu uygulama sertifikalı acil durum telsizi yerine kullanılamaz.
