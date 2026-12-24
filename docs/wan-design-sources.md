# WAN tasarım kaynakları

Bu not, Android WAN taşıma planında doğrulanan dış kaynakları ve değişebilecek artifact bilgisini saklar.

- WebRTC peer connections / signaling / ICE / TURN: https://webrtc.org/getting-started/peer-connections — signaling WebRTC standardının parçası değildir; SDP ve ICE candidate değişimi ayrı bir signaling kanalı ister. STUN/TURN ICE server listesinde yapılandırılır.
- WebRTC DataChannel güvenliği: https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels — DataChannel trafiği DTLS ile şifrelenir; uygulama düzeyi AES-GCM yine gerekli, çünkü kullanıcı relay/forwarder dahil E2EE istiyor.
- Coturn REST auth: https://github.com/coturn/coturn/blob/master/README.turnserver — `--use-auth-secret` kısa ömürlü TURN credential üretimine imkân verir; Coturn ve backend tarafında ortak secret tutulmalı, app içine konmamalı.
- Coturn abuse sınırları (aynı README): `--total-quota` global eşzamanlı allocation sayısı, `--user-quota` kullanıcı başına eşzamanlı allocation sayısı, `--max-bps` TURN oturumu başına bayt/saniye ve `--bps-capacity` toplam bayt/saniye kapasitesidir; giriş/çıkış akışları ayrı sınırlandırılır. Dağıtım örneğindeki değerler operatörün kapasiteye göre ayarlayacağı başlangıç sınırlarıdır.
- Concentus artifact metadata: https://central.sonatype.com/artifact/io.github.jaredmdobson/concentus — saf Java Opus encoder/decoder artifact’i `io.github.jaredmdobson:concentus:1.0.2`; Android runtime ve ses kalitesi/CPU gerçek cihazlarda ayrıca sınanmalı.
- Maven Central WebRTC Android artifact araması: https://search.maven.org/solrsearch/select?q=g:%22io.github.webrtc-sdk%22+AND+a:%22android%22&rows=1&wt=json — arama sırasında `io.github.webrtc-sdk:android:125.6422.07` güncel sürüm olarak raporlandı; release build/ABI boyutu test edilmeden üretim kararı sayılmaz.
