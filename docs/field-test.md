# Andırın VOX — Android saha doğrulama formu

> **Test durumu: bu Sandbox'ta yürütülmedi.** Android SDK, Gradle/Gradle wrapper, APK ve fiziksel Android cihaz bulunmadığından aşağıdaki maddeler kabul adımlarıdır; sonuçları “geçti” olarak işaretlemeyin. Uygulama doğrulanmış/sertifikalı acil durum haberleşme sistemi değildir.

## Hazırlık

| Alan | Kaydedilecek değer |
| --- | --- |
| Tarih / test sorumlusu | ______________________________ |
| Android cihaz A / model / Android sürümü | ______________________________ |
| Android cihaz B / model / Android sürümü | ______________________________ |
| Uygulama build / commit | ______________________________ |
| Wi‑Fi erişim noktası veya hotspot / bant | ______________________________ |
| Multicast grup / UDP port / kanal | ______________________________ |
| Ağ yöneticisi izin/onayı | ______________________________ |

İki cihazı aynı Wi‑Fi veya hotspot ağına bağlayın. Ağda istemci/AP yalıtımı kapalı olmalı ve UDP multicast'in engellenmediği ağ yöneticisi tarafından doğrulanmalıdır. Her iki istasyonda aynı grup, port, kanal ve en az 32 UTF‑8 baytlık ortak HMAC anahtarını güvenli ve bant dışı yöntemle yapılandırın. Gerçek anahtarı test günlüğüne yazmayın. İki cihazın da v2 build kullandığını doğrulayın; v1 ile uyumluluk yoktur.

## Kabul adımları

| # | Kontrol | Beklenen sonuç | Sonuç / not |
| --- | --- | --- | --- |
| 1 | Uygulamayı Expo Go değil, `modules/vox-radio` içeren özel Android build ile açın. | Native modül hazır görünür; açılış çökmez. | ☐ Geçti ☐ Kaldı |
| 2 | İlk oturumda mikrofon ve bildirim izinlerini verin; konum iznini henüz vermeyin. | Oturum başlatırken mikrofon/foreground-service akışı çalışır; arka plan konum izni istenmez. | ☐ Geçti ☐ Kaldı |
| 3 | İki cihazda aynı v2 kanal değerleri ve anahtarla oturum açın. | Foreground bildirim görünür; multicast alımı yerel ağda başlar. | ☐ Geçti ☐ Kaldı |
| 4 | A'dan basılı-tut PTT ile konuşup bırakın; B'den tekrarlayın. | Her iki yönde yayın/dinleme durumu doğru; bırakınca END; ses tam 640 bayt/20 ms PCM çerçeveleriyle taşınır. | ☐ Geçti ☐ Kaldı |
| 5 | A konuşurken B'de PTT'ye basın; göndericiyi durdurun/ağını kesin. | Meşgul/çakışma davranışı kaydedilir; END veya 3 saniyelik lease sonrası kanal serbest kalır. | ☐ Geçti ☐ Kaldı |
| 6 | Türkçe karakterli metin ve sınıra yakın mesaj gönderin. | UTF‑8 metin tek kez ulaşır; 180 karakter/512 bayt sınırları uygulanır. | ☐ Geçti ☐ Kaldı |
| 7 | Yanlış anahtar veya farklı kanal kullanın, sonra doğru ayara dönün. | HMAC/kanal uyuşmazlığı paketleri işlenmez; doğru ayarda tekrar alınır. | ☐ Geçti ☐ Kaldı |
| 8 | Bir cihazda oturumu kapatıp yeniden açın. | Yeni 32 bit session ID ve sıfırlanmış sayaçlarla eşleşme yeniden çalışır; eski START/END eski oturum eşleşmesini bozmaz. | ☐ Geçti ☐ Kaldı |
| 9 | Protokol test düzeneğiyle aynı imzalı sender/session/type/sequence paketini tekrar oynatın; ayrıca sıra dışı fakat 32 paketlik pencere içindeki sıralamayı deneyin. | HMAC doğrulamasından sonra yinelenen/eski sıra reddedilir; pencere içi paket kaybı/sıra değişimi gözlemlenir. Bu pencere yalnız bellektedir, kalıcı koruma değildir. | ☐ Geçti ☐ Kaldı |
| 10 | Yalnız “Konumumu al / paylaş” düğmesine dokunup izin verin. | Tek seferlik konum, doğruluk ve mevcutsa rakım gösterilir/paylaşılır; gönderilmeyen arka plan konumu yoktur. | ☐ Geçti ☐ Kaldı |
| 11 | Alınan koordinatı kopyalayıp Android harita uygulamasıyla açın. | Ondalık koordinat doğru kopyalanır; `geo:` intent'i hedef uygulamada konumu açar. | ☐ Geçti ☐ Kaldı |
| 12 | İnternet açıkken topoğrafik haritayı ve atfı, sonra internet kapalıyken karoları kontrol edin. | Karolar ve © OSM/SRTM/OpenTopoMap (CC BY-SA 3.0) atfı görünür; çevrimdışı yeni karo garantisi yoktur; LAN PTT/GPS ayrı kalır. | ☐ Geçti ☐ Kaldı |
| 13 | Radyo açıkken ekranı kilitleyin; en az 5 dakika alım, sonra PTT ve durdurma deneyin. | Foreground servis devam eder; OEM pil kısıtları, bildirim, wake lock, ses odağı ve kaynak bırakma not edilir. | ☐ Geçti ☐ Kaldı |
| 14 | Wi‑Fi'yi kapatın, oturumu durdurun, uygulamayı tekrar açın; izinleri reddederek de deneyin. | Socket, MulticastLock, AudioRecord/Track, ses odağı, AudioManager modu ve wake lock bırakılır; hata görünür ve çökme olmaz. | ☐ Geçti ☐ Kaldı |

## Başarı ölçütü ve kayıt

Her iki yönde PTT, metin, yanlış anahtar/kanal reddi, session restart, tekrar paket, kullanıcı eylemiyle konum, kopyalama/açma ve durdurma/ekran kilidi iki cihazda gözlenmelidir. Cihaz modeli, Android sürümü, hotspot/router, paket kaybı, çakışma, ses gecikmesi, pil ve başarısız adımlar kaydedilir. Multicast koşulları üretici/ağ yapılandırmasına bağlıdır; otomatik Vitest/JUnit testleri fiziksel cihazı kanıtlamaz. Kotlin/JUnit testleri bu Sandbox'ta Gradle/Android SDK olmadığı için yürütülmemiştir.

**Sınırlamalar:** HMAC-SHA256 bütünlük ve ortak anahtar denetimidir, şifreleme değildir. Replay penceresi 32 paket/akış, en çok 128 bellekteki akışla sınırlı; servis yeniden başlatılınca sıfırlanır ve zaman damgası yaş doğrulaması yoktur. Ses sıkıştırmasız 16 kHz mono PCM, 20 ms/640 bayttır; gerçek Opus/JNI yoktur. Bu uygulama hassas/yaşam-kritik kullanım için onaylı telsiz yerine kullanılamaz.
