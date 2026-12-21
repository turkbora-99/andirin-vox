# Andırın VOX — Kaynaklar ve dış bağımlılık notları

## Harita ve yer verisi

- **OpenTopoMap kullanım/lisans sayfası:** https://opentopomap.org/about — OpenStreetMap + SRTM verisinden topoğrafik harita; kontur ve hillshade. Raster karo kalıbı `https://{a|b|c}.tile.opentopomap.org/{z}/{x}/{y}.png`. Görünür Türkçe atıf: “Harita verileri: © OpenStreetMap katkıcıları ve SRTM · Harita stili: © OpenTopoMap (CC BY-SA 3.0)”. Sağlayıcının kullanım/kapasite koşulları geçerlidir; toplu indirme/önbellekleme bu üründe yapılmaz.
- **OpenStreetMap Wiki — OpenTopoMap:** https://wiki.openstreetmap.org/wiki/OpenTopoMap — kontur, hillshade, OSM/SRTM, karo kaynağı ve CC-BY-SA 3.0 lisans özeti.
- **Andırın koordinatları:** https://en.wikipedia.org/wiki/And%C4%B1r%C4%B1n — ilçe merkezinin koordinatı 37°34′35″N, 36°21′02″E = 37.57639, 36.35056; yaklaşık 1.050 m rakım ilçe bilgisi olarak anılır. Uygulama rakımı yalnızca cihazın mevcut ölçüsünden raporlar, merkez değerini canlı GPS gibi göstermez.

## Android/Expo uygulama altyapısı

- **Expo local native module tutorial:** https://docs.expo.dev/modules/native-module-tutorial/ — Android Kotlin native module ve Expo Modules API.
- **Expo local/standalone module creation:** https://docs.expo.dev/more/create-expo-module/ — yerel modül yapısı.
- **Expo Location SDK:** https://docs.expo.dev/versions/latest/sdk/location/ — foreground izinleri ve tek seferlik `getCurrentPositionAsync` akışı.
- **Expo video config plugin source:** `node_modules/expo-video/plugin/src/withExpoVideo.ts` — bu proje `supportsBackgroundPlayback` ve PiP ayarlarını açtığında ayrı video playback foreground service/izinleri ve PiP manifest seçeneği eklenirdi. VOX kendi microphone/mediaPlayback servisini kullandığı, video/PiP özelliği olmadığı için bu iki gereksiz seçeneği etkinleştirmez.
