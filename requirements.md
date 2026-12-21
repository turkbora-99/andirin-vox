# Andırın VOX — Ürün Gereksinimleri

## Ürün amacı ve kullanıcı deneyimi

Andırın VOX, aynı Wi‑Fi veya telefon hotspot'una bağlı Android cihazlar arasında internet olmadan çalışan, tek elle kullanılabilir yerel ağ Bas-Konuş (PTT) uygulamasıdır. Kısa metin ve yalnızca kullanıcının açık eylemiyle alınan/paylaşılan koordinat desteği vardır. Ürün kritik haberleşme sertifikalı telsiz değildir.

- Türkçe, koyu mod öncelikli, yüksek kontrastlı saha arayüzü; yayın, dinleme, boşta, kanal meşgul ve hata durumları renk yanında metinle de ayrılır.
- Telsiz ekranı büyük basılı-tut PTT kontrolü, aktif konuşmacı, kanal, bağlantı ve izin durumlarını gösterir.
- Mesaj ekranı kısa kanal metnini ve alınan konumları gösterir. Kullanıcı konum düğmesine basmadan arka planda konum alınmaz.
- Ayarlarda istasyon adı/ID, multicast grubu, UDP portu, kanal ve ortak kanal anahtarı bulunur. İstasyon kimliği 1–32 UTF‑8 bayt, mesaj en çok 180 karakter/512 UTF‑8 bayt, anahtar en az 32 UTF‑8 bayttır. Anahtar Android'de SecureStore ile saklanır; web önizlemesi onu yalnızca bellekte tutar.
- Topoğrafik harita Andırın merkezinde (**37.57639, 36.35056**) başlar; yakınlaştırma/kaydırma, paylaşılan konum işareti ve koordinat kopyalama/harici haritada açma sunar.

## Ağ, wire protokolü ve güvenlik

- Varsayılan multicast adresi `239.255.42.1`, UDP portu `42190`; Android kanal seçimi 1–8'dir. Wire alanı 1–15 aralığını taşır.
- Eşten eşe UDP multicast; paket türleri `START`, `AUDIO`, `END`, `HEARTBEAT`, `TEXT`, `LOCATION`. Paket sınırı HMAC dahil 1200 bayttır.
- Yalnızca **v2** wire formatı uygulanır; v1 istemcilerle geriye uyumluluk yoktur. Sabit 20 bayt big-endian başlık: `VX` (2), sürüm (1), tür (1), kanal (1), unsigned sıra (4), epoch-saniye zaman damgası (4), unsigned oturum kimliği (4), gönderen UTF‑8 bayt uzunluğu (1), payload uzunluğu (2). Sonra 1–32 bayt gönderen kimliği, payload ve imzalı başlık+gövde üzerinde HMAC‑SHA256'ın ilk 16 baytı gelir.
- Sıra sayacı her paket türü ve oturum için ayrı 32 bit sayaçtır; zaman damgası saniye hassasiyetindedir. Her servis başlangıcında 32 bit rastgele oturum kimliği üretilir.
- Android'de paket biçimi/HMAC doğrulamasından sonra gönderen/oturum/tür başına 32 paketlik kayan tekrar penceresi uygulanır; en fazla 128 akış bellekte LRU olarak tutulur. Bu **bellek içi ve sınırlı** korumadır: servis yeniden başlayınca veya akış LRU'dan atılınca geçmiş kalıcı olarak tutulmaz. Sistem saatine bağlı yaş/tazelik doğrulaması yapılmaz; zaman damgası sıralama/teşhis içindir. Bu sınırlar güvenlik garantisi olarak yorumlanmamalıdır.
- HMAC, ortak anahtarla paket bütünlüğü ve anahtarı bilen bir eşten geldiğine dair doğrulama sağlar; **şifreleme değildir**. Yayın içeriği ve koordinatlar aynı yerel ağdaki gözlemcilere karşı gizlenmez; ortak anahtarı bilen bir katılımcı başka bir istasyon kimliğini taklit edebilir. Anahtarı bant dışı güvenli paylaşın.
- Paket self-echo'ları atılır; lease zaman aşımı ve istemci durum makinesi meşgul kanalı yönetir. Multicast, ağ genelinde atomik konuşmacı kilidi sağlamaz; eşzamanlı basma/yarışlar saha testinde değerlendirilmelidir.

### Konum yükü

`LOCATION` payload'ı big-endian 24 bayttır: enlem double, boylam double, doğruluk float (bilinmiyorsa `-1`), rakım float (bilinmiyorsa NaN). Geçerli rakım aralığı −1.000…10.000 m; doğruluk 0…100.000 m'dir. Rakım yalnızca cihazın mevcut ölçümünden alınır.

## Ses, servis ve platform

- Android özel build'de foreground service; AudioRecord/AudioTrack, AudioFocus, Wi‑Fi MulticastLock ve gerektiğinde CPU wake lock kullanılır. Servis komutları tek iş parçacıklı sıraya alınır; kaynaklar durdurma/hata yollarında bırakılır.
- Ses profili gerçek Opus değildir: **16 kHz, mono PCM16, 20 ms, her AUDIO payload tam 640 bayt**, 8 çerçeveli küçük jitter kuyruğu. AEC/NS/AGC donanım destekliyorsa açılır.
- Android 13+ mikrofon ve bildirim izinleri oturum başlatma anında istenir. Konum foreground'da yalnızca kullanıcı talebiyle alınır; arka plan konum servisi yoktur.
- Fiziksel PTT tuşu OEM'e özgü olduğu için bu build'de garanti edilmez; uygulama içindeki büyük PTT ana kontrol yoludur.

## Harita ve çevrimdışı davranış

- Harita katmanı OpenTopoMap raster karolarını (`https://{a|b|c}.tile.opentopomap.org/{z}/{x}/{y}.png`) kullanır; OSM verisi/SRTM topoğrafyası ve gölgelendirme sağlar. Harita üstünde kısa, altında tam Türkçe atıf: OpenStreetMap katkıcıları, SRTM ve OpenTopoMap (CC BY-SA 3.0).
- Harita karoları internet ister ve üçüncü taraf sağlayıcıya bağlıdır. Toplu çevrimdışı indirme/önbellekleme yapılmaz. İnternet yokken GPS ve yerel telsiz bağımsız çalışabilir; topoğrafik karo görünürlüğü garanti edilmez.

## Doğrulama ve kabul

- TypeScript/Vitest kapsamı protokol v2 gidiş-dönüşü, hatalı uzunluk/HMAC/UTF‑8, koordinatlar, sıra tekrar penceresi ve deterministik PTT state-machine davranışını kapsar.
- Kotlin protokol, replay-window, jitter-buffer ve state-machine için JUnit kaynak testleri vardır; bu çalışma ortamında Android SDK/Gradle/adb bulunmadığından Kotlin derlemesi/JUnit ve fiziksel cihaz testi yürütülemez.
- Expo web/Go önizlemesi yalnızca arayüz/demo davranışıdır; gerçek UDP multicast, native mikrofon, ekran kilidi veya Android servis kanıtı değildir. Cihaz testi tamamlanmadıkça “çalışıyor/saha doğrulandı” denmez.
- Android saha kabul listesi: `docs/field-test.md`. Hedef/kısıt, cihaz izinleri, AP yalıtımı, hotspot multicast, yanlış anahtar, PTT, ekran kilidi, konum ve kaynak bırakma kontrolleridir.

## Açık ürün sınırları

- Proje sabit Expo SDK 58 / React Native / TypeScript altyapısını korur; Android Kotlin modülü `modules/vox-radio` altındadır. Alt sorumluluklar kod paketleri olarak ayrıdır, ayrı Gradle alt projeleri değildir.
- İnternet relay'i, üyelik, ses şifreleme, gerçek Opus/JNI, teslim alındısı, kalıcı replay defteri, donanım PTT garantisi ve yaşam güvenliği sertifikası yoktur.
- Android native modül Expo Go'da bulunmaz; özel Android development build ve gerçek iki cihaz gereklidir. Bu Sandbox'ta Android derlemesi ve saha testi doğrulanmamıştır.
