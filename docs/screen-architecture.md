# Andırın VOX — Ekran Bileşen Mimarisi

Tasarım tokenları ve saha düzeni önce [`design-system.md`](design-system.md) içinde tanımlanır. Bu belge bu sistemin dört sekmede nasıl uygulandığını ve durumun ekrandan native servise nasıl aktığını gösterir.

## Ortak bileşenler

- `components/vox/field-chrome.tsx`: `FieldTopBar` tek satır çağrı kimliği/kanal/LED sunar; bilgi simgesi `InfoModal` açar. `StateBadge` TX/RX/meşgul/boşta durumlarını metinle gösterir. `AudioSpectrum` dBFS telemetrisini görselleştirir; `CountdownRing` PTT sınırını sayar.
- `components/vox/ui.tsx`: `Screen` güvenli alanı uygular. `Panel`, `PrimaryButton`, `OutlineButton` ve `Toast` ortak yüzey/eylem desenlerini sağlar.
- `components/vox/ActiveStations.tsx`: Telsiz ve Mesajlar'da Wi‑Fi/hotspot algısını, yerel servis hazır olmasını ve HMAC doğrulanmış aktif peer sayısını ayrı gösteren ortak listedir.
- `lib/radio-context.tsx`: ekranları native bridge'den ayırır. Ayar ve SecureStore anahtarını, native/demo bağlantıyı, mesajları, geçici canlı peer konumlarını, okunmamış sayısını, son konuşmacıyı, TX başlangıcını, ses telemetrisini ve istasyon RTT'lerini yönetir. Canlı konumlar aktif peer'den düşme veya 15 saniyelik tazelik süresini aşma durumunda temizlenir.

## Telsiz

Kaynak: `app/(tabs)/index.tsx`.

PTT ana alanı varsayılan olarak basılı-tut davranır. Kilit mandalı yayın sürerken kilidi kapatıp yayın bırakmaya izin verir. 30 saniyelik UI failsafe native foreground servisinin zaman aşımına ek korumadır. AudioSpectrum, dBFS, AEC/NS/AGC ve PCM16 bilgisi native olaylarla beslenir. Telemetri gelmezse değer `—` olarak kalır. Ortak `ActiveStations` paneli sender ID, RTT ve son görülme zamanını gösterir; yalnız HMAC doğrulaması geçmiş güncel peer'ler listelenir. Son konuşmacı, yeni bir anons gelene kadar HUD'da kalır ve yerel tercihte saklanır.

## Arazi

Kaynaklar: `app/(tabs)/map.tsx`, `components/vox/TerrainMap.tsx`.

`TerrainMap` HUD ile tab bar arasındaki kullanılabilir alanı doldurur. Zoom, katman kaynağı, çevrimdışı durum, koordinat, kopyalama ve haritada açma yarı saydam kapsüllerdedir. `messages[].location` tek seferlik pinleri, aktif HMAC doğrulanmış istasyonlardan gelen canlı telemetry ise ayrı canlı pinleri üretir. Aktif peer kaybolunca marker hemen silinir; son konum alımından 15 saniye geçince de state ve harita temizlenir. Kullanıcı canlı paylaşımı açıkça başlatır/durdurur; foreground service bildirimi paylaşım boyunca görünür. GPS marker ayrıca kullanıcı isteğiyle alınan foreground fix'e bağlıdır; accuracy halkası ölçüm doğruluğunu belirtir. Mesafe/kerteriz, GPS fix ve seçili pin birlikte varsa hesaplanır. Yön, konum çiftinin coğrafi bearing'idir; cihaz pusulası heading'i değildir. Karolar çevrimiçi OpenTopoMap'ten gelir; çevrimdışı indirme ve garanti yoktur.

## Mesajlar

Kaynak: `app/(tabs)/messages.tsx`.

TAMAM, BEKLEMEDE, KONUMA GEÇ ve ACİL DURUM düğmeleri taslağı doldurur; gönderim ayrıca kullanıcı eylemi ister. `ActiveStations` paneli mesaj geçmişinden bağımsız olarak doğrulanmış eşleri gösterir. Tek-seferlik koordinat kartları kopyalama ve haritada açma eylemlerini sunar; canlı telemetri mesaj listesine veya unread sayacına girmez. HMAC rozeti bütünlük/doğrulamayı, AES-GCM rozeti seçilmiş kanal kipini gösterir. Açıklama HMAC'in gizlilik sağlamadığını belirtir. Sekme odaklandığında unread count temizlenir; teslim alındısı üretilmez.

## Ayarlar

Kaynak: `app/(tabs)/settings.tsx`.

İstasyon, LAN/UDP, güvenlik ve paylaşım alanları ayrıdır. Ağ paneli iki cihazı aynı Wi‑Fi veya telefon erişim noktasına bağlama adımlarını verir. Android kısayolları sistem Wi‑Fi ve tethering ayarlarını açar; OEM doğrudan ekranı sunmazsa genel Ayarlar'a geçer. Hotspot istemci yalıtımı multicast'i engelleyebilir ve uygulama bunu değiştirmez. Multicast/AP isolation `Doğrulanmadı` olarak kalır. Görünen eş sayısı yalnızca native istasyon telemetrisinden gelir. AES-GCM seçeneği diğer istasyonlarla kip eşleşmesi gerektirir; ayar oturum kapalıyken kaydedilir. QR/JSON, kanal/grup/port/anahtar/kip içerir. Anahtar QR veya ekrandaki kodda açıkça okunabildiği için aktarım yalnızca güvenilir kanalda yapılmalıdır. İçe aktarma formu doldurur ve otomatik bağlanmaz.

## Veri akışı

1. Android `PttForegroundService` `onStatus`, `onAudioLevel`, `onStations`, `onMessage`, `onLocation`, `onLiveLocation`, `onLocalLiveLocation` ve `onLocationSharingStatus` olaylarını yayımlar.
2. `RadioContext` olayları React state'e dönüştürür; `onStations` güncel peer listesini ve offline cleanup'i, `onAudioLevel` gerçek PCM dBFS ve efekt durumunu, live-location eventleri geçici peer/local marker state'ini sağlar.
3. `Telsiz` PTT metodlarını ve telemetriyi kullanır. `Mesajlar` mesaj/tek-seferlik koordinat verisi ve ortak aktif peer panelini, `Arazi` tek-seferlik ve canlı konumları/paylaşım kontrolünü, `Ayarlar` yapılandırma ve eş telemetrisini kullanır.
4. Web/Expo Go'da native radio bridge yoktur. Ekran bunu demo olarak açıkça işaretler; demo eylemleri gerçek UDP ya da ses yayını yapmaz.
