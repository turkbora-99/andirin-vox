# Andırın VOX — Mimari ve Tasarım

## Ürün yaklaşımı ve tasarım

Andırın VOX, dağlık sahada ekiplerin aynı yerel ağda internet olmadan konuşması için Android odaklı PTT arayüzüdür. Sabit Expo Router / React Native / TypeScript altyapısı üstünde, Android telsiz motoru `modules/vox-radio` içindeki yerel Expo/Kotlin modülüdür. Web Preview yalnızca görsel ve demo akışıdır; gerçek UDP/ses servisi değildir.

- **Tasarım hareketi:** Koyu saha ekipmanı arayüzü ile ölçüm cihazı HUD'ının birleşimi.
- **İlkeler:** okunabilirlik ve büyük dokunma alanı; ağ/ses/izin durumunun görünürlüğü; konumda açık kullanıcı eylemi; işlevsel ve ölçülü efekt.
- **Renk:** grafit/lacivert zemin; cyan ölçüm/bağlantı; lime hazır; coral yayın/hata; amber dikkat. Renk her zaman metin/ikonla birlikte kullanılır.
- **Yerleşim:** tek elle kullanılan dikey panel, baskın basılı-tut PTT, sabit Telsiz/Harita/Mesajlar/Ayarlar sekmeleri.
- **İmza:** dağ hattı + sinyal çizgili VOX amblemi; ince teknik ayırıcılar; hizalı mono koordinat/rakamlar.
- **Etkileşim:** PTT yalnız basılıyken yayınlar; dokunsal tepki; mesaj/konum kullanıcı eyleminden sonra gönderilir. Demo/gerçek native ayrımı görünürdür.
- **Marka:** saha ekipleri için hafif, net ve çevik yerel telsiz. Saha-Cyan `#37E6D0`.

## Katmanlar ve veri akışı

1. `app/(tabs)/*`: dört sekmeli ekran; ağ/ses protokolü doğrudan çağrılmaz.
2. `lib/radio-context.tsx`: ayar, SecureStore, bağlantı/PTT/mesaj/konum olaylarını tek arayüzde toplar; demo ile native yolu ayırır.
3. `src/core-protocol`: saf TypeScript v2 codec/HMAC, lokasyon ve metin kodlaması, kayan tekrar penceresi; Vitest ile test edilir.
4. `src/ptt`: test edilebilir TypeScript durum makinesi (UI/demo referansı).
5. `modules/vox-radio/src`: Expo Modules API sözleşmesi ve olaylar.
6. `modules/vox-radio/android/src/main/java/expo/modules/voxradio/`: Kotlin protocol, network, audio ve ptt paketleri; `PttForegroundService` komutları tek executor'da sıraya alır, multicast/UDP, HMAC sonrası replay guard, PTT lease ve ses I/O'sunu yönetir.
7. `expo-location`: tek seferlik foreground GPS. Arka plan konum takibi yoktur.

### Wire protokolü v2

Bütün çok baytlı alanlar big-endian'dir. UDP datagramı HMAC etiketi dahil en çok 1.200 bayttır.

| Ofset | Boyut | Alan |
| --- | ---: | --- |
| 0 | 2 | Magic: ASCII `VX` |
| 2 | 1 | Sürüm: `2` |
| 3 | 1 | Tür: START=1, AUDIO=2, END=3, HEARTBEAT=4, TEXT=5, LOCATION=6 |
| 4 | 1 | Kanal: wire değeri 1–15 (arayüz 1–8) |
| 5 | 4 | Paket türü/oturum başına unsigned sequence |
| 9 | 4 | Unix epoch saniyesi (32 bit; milisaniye API'de saniyeye aşağı yuvarlanır) |
| 13 | 4 | Başlangıçta üretilen unsigned 32 bit session ID |
| 17 | 1 | Gönderen ID'sinin UTF‑8 bayt uzunluğu (1–32) |
| 18 | 2 | Payload bayt uzunluğu |
| 20 | değişken | Gönderen UTF‑8, sonra payload |
| son | 16 | Önceki tüm baytlara HMAC-SHA256 uygulamasının ilk 16 baytı |

HMAC başlık ve gövdeyi doğrular, gizlilik sağlamaz. V1 eski istemcilerle uyumlu değildir. Her paket tipi için ayrı sıra sayacı kullanılır; unsigned sayaç sarar. Android alıcı HMAC doğrulamasından sonra her (sender, session, type) akışı için 32 sıra numaralı kayar pencere kullanır, 128 akışı LRU ile bellekte tutar. Bu kalıcı değildir ve servis yeniden başlatıldığında sıfırlanır; LRU'dan atılan akış da geçmişini kaybeder. Epoch zamanı taşınır fakat saat farkları ve saat senkronizasyonu varsayımı olmaması nedeniyle paket yaşı reddi yapılmaz. Replay denetimi tek başına kimlik doğrulama veya güvenlik garantisi değildir.

`LOCATION` yükü 24 bayttır: enlem double, boylam double, doğruluk float (`-1` bilinmiyor), rakım float (NaN bilinmiyor). `TEXT` 1–512 UTF‑8 bayttır; Android alıcısı katı UTF‑8 çözümleme yapar. `AUDIO` yükü sıkıştırmasız 16 kHz mono PCM16 için tam 640 bayt/20 ms'dir; Opus codec yalnızca entegrasyon arayüzü olarak bulunur.

## PTT/Android yaşam döngüsü

- `ACTION_START` Android foreground servisini hemen öne alır; başlat/durdur/PTT/metin/konum komutları tek executor sırasını izler.
- Oturum başlangıcı sender ID'yi trimler, yeni session ID üretir, her tür sayacını ve replay penceresini sıfırlar.
- Multicast transport paketleri doğrular; self-echo ve başka kanal atılır; HMAC doğrulaması tamamlandıktan sonra replay guard çağrılır.
- START/AUDIO/END/HEARTBEAT aktif (sender, session) kimliğiyle eşleşmelidir; bozuk UTF‑8 metin ve 640 bayttan farklı ses çerçevesi işlenmez.
- AudioRecord/AudioTrack alanlara hata çıkarabilecek start/play çağrılarından önce atanır; hata/durdurma sonunda bırakılır. AudioManager modu yalnızca servis değiştirdiyse önceki değere döner.
- Ön plan bildirimi, audio focus, MulticastLock ve CPU wake lock üretici/Android sürümüne göre saha testinde doğrulanır.

## Harita

- Raster şablonu `https://{a|b|c}.tile.opentopomap.org/{z}/{x}/{y}.png`, başlangıç 37.57639, 36.35056.
- Haritanın üzerinde kısa `© OpenStreetMap · SRTM · OpenTopoMap · CC BY-SA 3.0`, altında tam Türkçe kaynak atfı bulunur. Karolar internet ister; toplu çevrimdışı indirme/önbellekleme yoktur.
- GPS koordinat kartı, harita sağlayıcısından bağımsızdır. İnternet veya tile servisinin sürekliliği garanti edilmez.

## Platform, test ve açık sınırlar

- Expo Go/web yalnızca demo; Android özel build gereklidir. SDK/Gradle/adb bulunmayan bu Sandbox'ta Kotlin derlemesi, JUnit ve fiziksel cihaz kabul testi yürütülemez.
- TypeScript/Vitest testleri çalıştırılabilir. Android kaynak JUnit testleri kaynakta bulunur, ancak bu ortamda koşturulmuş sayılmaz.
- Multicast router/hotspot, AP isolation, ekran kapalı pil kısıtlamaları ve tek konuşmacı yarışı üretici/ağ davranışına bağlıdır. Donanım PTT, internet relay'i, gerçek Opus/JNI, ses şifrelemesi ve sertifikalı acil durum sistemi kapsam dışıdır.

## Tasarım tokenları

- Arka plan `#071018`; yüzey `#0E1A24`; yükseltilmiş panel `#12222D`; çerçeve `#20323D`.
- Metin `#EAF4F6`; ikincil `#89A0AA`; eylem `#37E6D0`; hazır `#D9F26B`; yayın/hata `#FF6B63`; amber `#F4B85B`.
- Ana PTT tam genişliğe yakın ve en az 88 dp yüksek; dokunma alanları büyük, koordinatlar tabular/mono biçimlidir.
