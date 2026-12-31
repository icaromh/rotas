import ExpoModulesCore
import Darwin
import Foundation
import MapKit
import Network
import CoreGraphics
import Photos
import UIKit

private let kTileSize: Int = 256
private let kTilePixels: Int = kTileSize * kTileSize
private let kEarthCircumferenceM: Double = 40_075_016.686
private let kClearCorridorMeters: Double = 58.0

private struct MercatorPolyline {
  let xs: [Double]
  let ys: [Double]
  let minX: Double
  let maxX: Double
  let minY: Double
  let maxY: Double
}

@inline(__always)
private func lngToNormX(_ lng: Double) -> Double {
  return (lng + 180.0) / 360.0
}

@inline(__always)
private func latToNormY(_ lat: Double) -> Double {
  let clamped = max(-85.051129, min(85.051129, lat))
  let sinLat = sin(clamped * .pi / 180.0)
  return 0.5 - log((1.0 + sinLat) / (1.0 - sinLat)) / (4.0 * .pi)
}

private func buildMercatorPolyline(from coords: [[Double]]) -> MercatorPolyline? {
  guard coords.count >= 2 else { return nil }
  var xs = [Double]()
  var ys = [Double]()
  xs.reserveCapacity(coords.count)
  ys.reserveCapacity(coords.count)
  var minX = Double.infinity
  var maxX = -Double.infinity
  var minY = Double.infinity
  var maxY = -Double.infinity

  for pt in coords {
    guard pt.count >= 2 else { continue }
    let nx = lngToNormX(pt[0])
    let ny = latToNormY(pt[1])
    xs.append(nx)
    ys.append(ny)
    if nx < minX { minX = nx }
    if nx > maxX { maxX = nx }
    if ny < minY { minY = ny }
    if ny > maxY { maxY = ny }
  }
  guard xs.count >= 2 else { return nil }
  return MercatorPolyline(xs: xs, ys: ys, minX: minX, maxX: maxX, minY: minY, maxY: maxY)
}

// MARK: - Ultra-fast Stored-Block PNG Encoder (< 2 ms per 256x256 tile over 127.0.0.1)

private let crcTable: [UInt32] = {
  var table = [UInt32](repeating: 0, count: 256)
  for n in 0..<256 {
    var c = UInt32(n)
    for _ in 0..<8 {
      c = (c & 1) != 0 ? (0xEDB88320 ^ (c >> 1)) : (c >> 1)
    }
    table[n] = c
  }
  return table
}()

@inline(__always)
private func crc32(_ bytes: UnsafeBufferPointer<UInt8>) -> UInt32 {
  var c: UInt32 = 0xFFFFFFFF
  for b in bytes {
    c = crcTable[Int((c ^ UInt32(b)) & 0xFF)] ^ (c >> 8)
  }
  return c ^ 0xFFFFFFFF
}

@inline(__always)
private func appendBE32(_ out: inout [UInt8], _ v: UInt32) {
  out.append(UInt8((v >> 24) & 0xFF))
  out.append(UInt8((v >> 16) & 0xFF))
  out.append(UInt8((v >> 8) & 0xFF))
  out.append(UInt8(v & 0xFF))
}

private func appendPNGChunk(_ out: inout [UInt8], type: [UInt8], payload: [UInt8]) {
  appendBE32(&out, UInt32(payload.count))
  let start = out.count
  out.append(contentsOf: type)
  out.append(contentsOf: payload)
  let crc = out.withUnsafeBufferPointer { buf -> UInt32 in
    let slice = UnsafeBufferPointer(start: buf.baseAddress!.advanced(by: start), count: 4 + payload.count)
    return crc32(slice)
  }
  appendBE32(&out, crc)
}

/// Encodes a straight-alpha (non-premultiplied) RGBA8888 buffer (w x h) into a standard PNG
/// using uncompressed zlib stored blocks (~1.5 ms vs 25 ms for UIImage.pngData).
private func encodeFastPNGStraightRGBA(rgba: UnsafePointer<UInt8>, width: Int, height: Int) -> Data {
  let rowBytes = width * 4
  let scanlineBytes = rowBytes + 1
  let rawLen = scanlineBytes * height

  var raw = [UInt8](repeating: 0, count: rawLen)
  var s1: UInt32 = 1
  var s2: UInt32 = 0
  let modAdler: UInt32 = 65521

  raw.withUnsafeMutableBufferPointer { dstBuf in
    let dstBase = dstBuf.baseAddress!
    for y in 0..<height {
      let dstRow = dstBase.advanced(by: y * scanlineBytes)
      dstRow[0] = 0 // Filter type: None
      s2 += s1
      let srcRow = rgba.advanced(by: y * rowBytes)
      memcpy(dstRow.advanced(by: 1), srcRow, rowBytes)
      for i in 0..<rowBytes {
        s1 += UInt32(srcRow[i])
        s2 += s1
        if (i & 255) == 255 {
          s1 %= modAdler
          s2 %= modAdler
        }
      }
      s1 %= modAdler
      s2 %= modAdler
    }
  }
  let adler = (s2 << 16) | s1

  let maxBlock = 65535
  let numBlocks = (rawLen + maxBlock - 1) / maxBlock
  var zlib = [UInt8]()
  zlib.reserveCapacity(2 + rawLen + numBlocks * 5 + 4)
  zlib.append(0x78)
  zlib.append(0x01)

  var offset = 0
  while offset < rawLen {
    let chunkLen = min(maxBlock, rawLen - offset)
    let isFinal: UInt8 = (offset + chunkLen >= rawLen) ? 1 : 0
    zlib.append(isFinal)
    let len16 = UInt16(chunkLen)
    let nlen16 = ~len16
    zlib.append(UInt8(len16 & 0xFF))
    zlib.append(UInt8((len16 >> 8) & 0xFF))
    zlib.append(UInt8(nlen16 & 0xFF))
    zlib.append(UInt8((nlen16 >> 8) & 0xFF))
    zlib.append(contentsOf: raw[offset..<(offset + chunkLen)])
    offset += chunkLen
  }
  appendBE32(&zlib, adler)

  var png = [UInt8]()
  png.reserveCapacity(8 + 25 + 12 + zlib.count + 12)
  png.append(contentsOf: [137, 80, 78, 71, 13, 10, 26, 10])

  var ihdr = [UInt8]()
  ihdr.reserveCapacity(13)
  appendBE32(&ihdr, UInt32(width))
  appendBE32(&ihdr, UInt32(height))
  ihdr.append(contentsOf: [8, 6, 0, 0, 0])
  appendPNGChunk(&png, type: [73, 72, 68, 82], payload: ihdr)
  appendPNGChunk(&png, type: [73, 68, 65, 84], payload: zlib)
  appendPNGChunk(&png, type: [73, 69, 78, 68], payload: [])

  return Data(png)
}

/// Generates a mathematically periodic (100% seamless across tile borders) 256x256
/// straight-alpha RGBA cloud mist buffer and a compressed PNG for untouched tiles.
private func makeSeamlessCloudAssets() -> ([UInt8], Data) {
  let w = kTileSize
  let h = kTileSize
  var straightPixels = [UInt8](repeating: 0, count: w * h * 4)
  var premulPixels = [UInt8](repeating: 0, count: w * h * 4)

  let baseR: Double = 26.0
  let baseG: Double = 38.0
  let baseB: Double = 58.0
  let baseA: Double = 0.87
  let twoPi = 2.0 * Double.pi

  for py in 0..<h {
    let v = Double(py) / Double(h)
    for px in 0..<w {
      let u = Double(px) / Double(w)

      let n1 =
        0.45 * sin(twoPi * (u * 1.0 + v * 1.0) + 0.4)
        + 0.35 * cos(twoPi * (u * 2.0 - v * 1.0) + 1.1)
        + 0.25 * sin(twoPi * (u * 1.0 - v * 2.0) + 2.3)
      let n2 =
        0.50 * cos(twoPi * (u * 3.0 + v * 2.0) + 0.7)
        + 0.30 * sin(twoPi * (u * 2.0 + v * 4.0) + 1.9)
        + 0.20 * cos(twoPi * (u * 4.0 - v * 3.0) + 0.2)

      let billow = max(0.0, min(1.0, (n1 * 0.55 + n2 * 0.30) * 0.5 + 0.5))
      let trough = max(0.0, min(1.0, (-n1 * 0.45 + n2 * 0.35) * 0.5 + 0.5))

      let billowAlpha = max(0.0, (billow - 0.35) * 0.38)
      let shadowAlpha = max(0.0, (trough - 0.42) * 0.30)

      var r = baseR * (1.0 - billowAlpha) + 158.0 * billowAlpha
      var g = baseG * (1.0 - billowAlpha) + 184.0 * billowAlpha
      var b = baseB * (1.0 - billowAlpha) + 219.0 * billowAlpha

      r = r * (1.0 - shadowAlpha) + 16.0 * shadowAlpha
      g = g * (1.0 - shadowAlpha) + 24.0 * shadowAlpha
      b = b * (1.0 - shadowAlpha) + 42.0 * shadowAlpha

      let a = max(0.76, min(0.92, baseA + billowAlpha * 0.08 - shadowAlpha * 0.04))

      let idx = (py * w + px) * 4
      straightPixels[idx + 0] = UInt8(max(0, min(255, Int(r))))
      straightPixels[idx + 1] = UInt8(max(0, min(255, Int(g))))
      straightPixels[idx + 2] = UInt8(max(0, min(255, Int(b))))
      straightPixels[idx + 3] = UInt8(max(0, min(255, Int(a * 255.0))))

      premulPixels[idx + 0] = UInt8(max(0, min(255, Int(r * a))))
      premulPixels[idx + 1] = UInt8(max(0, min(255, Int(g * a))))
      premulPixels[idx + 2] = UInt8(max(0, min(255, Int(b * a))))
      premulPixels[idx + 3] = straightPixels[idx + 3]
    }
  }

  // Compress the one-time empty cloud tile (~12 KB) via UIImage for tiny loopback transfers
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
  let provider = CGDataProvider(data: Data(premulPixels) as CFData)!
  let cgImage = CGImage(
    width: w,
    height: h,
    bitsPerComponent: 8,
    bitsPerPixel: 32,
    bytesPerRow: w * 4,
    space: colorSpace,
    bitmapInfo: bitmapInfo,
    provider: provider,
    decode: nil,
    shouldInterpolate: true,
    intent: .defaultIntent
  )!

  let emptyPng = UIImage(cgImage: cgImage).pngData() ?? straightPixels.withUnsafeBufferPointer { ptr in
    encodeFastPNGStraightRGBA(rgba: ptr.baseAddress!, width: w, height: h)
  }

  return (straightPixels, emptyPng)
}

/// Computes a fast deterministic 64-bit FNV-1a fingerprint of the historical activities.
private func computeActivitiesFingerprint(_ tracks: [MercatorPolyline]) -> String {
  var hash: UInt64 = 14695981039346656037
  let prime: UInt64 = 1099511628211
  @inline(__always) func mix(_ v: UInt64) {
    hash ^= v
    hash = hash &* prime
  }
  mix(UInt64(tracks.count))
  for t in tracks {
    mix(UInt64(t.xs.count))
    if let firstX = t.xs.first, let firstY = t.ys.first, let lastX = t.xs.last, let lastY = t.ys.last {
      mix(firstX.bitPattern)
      mix(firstY.bitPattern)
      mix(lastX.bitPattern)
      mix(lastY.bitPattern)
    }
  }
  return String(hash, radix: 16)
}

/// Fast O(pixels) soft-feathered capsule rasterizer into a 256x256 grayscale clear mask.
/// Replaces O(N^2) CoreGraphics CGContext.strokePath() — 500x-2000x faster on dense overlapping tracks!
@inline(__always)
private func rasterizeCapsule(
  mask: UnsafeMutablePointer<UInt8>,
  x0: Float,
  y0: Float,
  x1: Float,
  y1: Float,
  rInner: Float,
  rOuter: Float
) {
  let minX = max(0, Int(floor(min(x0, x1) - rOuter)))
  let maxX = min(kTileSize - 1, Int(ceil(max(x0, x1) + rOuter)))
  let minY = max(0, Int(floor(min(y0, y1) - rOuter)))
  let maxY = min(kTileSize - 1, Int(ceil(max(y0, y1) + rOuter)))
  if minX > maxX || minY > maxY { return }

  let dx = x1 - x0
  let dy = y1 - y0
  let lenSq = dx * dx + dy * dy
  let invLenSq: Float = lenSq > 1e-5 ? (1.0 / lenSq) : 0.0
  let rInnerSq = rInner * rInner
  let rOuterSq = rOuter * rOuter
  let featherSpan = max(0.5, rOuter - rInner)
  let invFeather = 255.0 / featherSpan

  for py in minY...maxY {
    let fy = Float(py) + 0.5
    let rowOffset = py * kTileSize
    let py0 = fy - y0
    for px in minX...maxX {
      let idx = rowOffset + px
      if mask[idx] == 255 { continue } // Already fully cleared — skip immediately!

      let fx = Float(px) + 0.5
      let px0 = fx - x0
      let t = lenSq > 1e-5 ? max(0.0, min(1.0, (px0 * dx + py0 * dy) * invLenSq)) : 0.0
      let cx = x0 + dx * t - fx
      let cy = y0 + dy * t - fy
      let dSq = cx * cx + cy * cy

      if dSq <= rInnerSq {
        mask[idx] = 255
      } else if dSq < rOuterSq {
        let dist = sqrt(dSq)
        let alpha = UInt8(max(0, min(255, Int((rOuter - dist) * invFeather))))
        if alpha > mask[idx] {
          mask[idx] = alpha
        }
      }
    }
  }
}

private final class FogTileEngine {
  private let lock = NSLock()
  private var activities: [MercatorPolyline] = []
  private var activitiesFingerprint: String = "empty"
  private var liveTrail: MercatorPolyline? = nil
  private var livePosition: (Double, Double)? = nil
  private var completedBlocks: [MercatorPolyline] = []
  private var historicalCompletedBlocks: [MercatorPolyline] = []
  private var blocksFingerprint: String = "noblocks"
  private var clearCompletedBlocks: Bool = true
  private var trackR: UInt8 = 249
  private var trackG: UInt8 = 115
  private var trackB: UInt8 = 22
  private var trackOpacity: UInt8 = 204
  private var trackStyleKey: String = "f97316-cc"
  private var version: Int = 1
  private var cityCovered: [MercatorPolyline] = []
  private var cityUncovered: [MercatorPolyline] = []
  private var cityStreetsGen: Int = 0

  private let cloudStraightRGBA: [UInt8]
  private let emptyFogPNG: Data
  private let transparentTilePNG: Data
  private let tileCache = NSCache<NSString, NSData>()
  private let trackTileCache = NSCache<NSString, NSData>()
  private let cityTileCache = NSCache<NSString, NSData>()
  private let diskCacheRoot: URL
  private let trackDiskCacheRoot: URL
  private let diskQueue = DispatchQueue(label: "cc.rotas.fogtiles.disk", qos: .utility)

  private let startLock = NSLock()
  private var listener: NWListener?
  private let networkQueue = DispatchQueue(label: "cc.rotas.fogtiles.network", qos: .userInteractive)
  private let renderQueue = DispatchQueue(label: "cc.rotas.fogtiles.render", qos: .userInteractive, attributes: .concurrent)
  private let renderSemaphore = DispatchSemaphore(value: 4)
  private let recoveryQueue = DispatchQueue(label: "cc.rotas.fogtiles.recovery", qos: .userInitiated)
  private var port: UInt16 = 0
  private var isListenerHealthy: Bool = false
  private var serverGeneration: Int = 0
  private var isBackgrounded: Bool = false
  private var wasBackgroundedSinceCheck: Bool = false
  private var lifecycleObservers: [NSObjectProtocol] = []
  var onServerRestarted: ((UInt16, Int) -> Void)?

  // Diagnostic timing counters
  private var statTotalPoints: Int = 0
  private var statSetActivitiesMs: Double = 0
  private var statRequests: Int = 0
  private var statRamHits: Int = 0
  private var statDiskHits: Int = 0
  private var statEmptyHits: Int = 0
  private var statRendered: Int = 0
  private var statSendErrors: Int = 0
  private var statRequestErrors: Int = 0
  private var statListenerErrors: Int = 0
  private var statListenerRestarts: Int = 0
  private var statSumRenderMs: Double = 0
  private var statMaxRenderMs: Double = 0
  private var statSumClipMs: Double = 0
  private var statSumDrawMs: Double = 0
  private var statSumEncodeMs: Double = 0

  init() {
    let (straight, png) = makeSeamlessCloudAssets()
    self.cloudStraightRGBA = straight
    self.emptyFogPNG = png
    let zeroPx = [UInt8](repeating: 0, count: 4)
    self.transparentTilePNG = zeroPx.withUnsafeBufferPointer { ptr in
      encodeFastPNGStraightRGBA(rgba: ptr.baseAddress!, width: 1, height: 1)
    }
    self.tileCache.countLimit = 600
    self.trackTileCache.countLimit = 600
    self.cityTileCache.countLimit = 200

    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory())
    self.diskCacheRoot = caches.appendingPathComponent("rotas-fog-tiles-v7", isDirectory: true)
    self.trackDiskCacheRoot = caches.appendingPathComponent("rotas-track-tiles-v1", isDirectory: true)
    try? FileManager.default.createDirectory(at: self.diskCacheRoot, withIntermediateDirectories: true)
    try? FileManager.default.createDirectory(at: self.trackDiskCacheRoot, withIntermediateDirectories: true)

    registerLifecycleObservers()
  }

  deinit {
    stop()
  }

  private func registerLifecycleObservers() {
    let nc = NotificationCenter.default
    let bgObs = nc.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      guard let self = self else { return }
      self.lock.lock()
      self.isBackgrounded = true
      self.wasBackgroundedSinceCheck = true
      self.lock.unlock()
    }
    let fgObs = nc.addObserver(
      forName: UIApplication.willEnterForegroundNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      guard let self = self else { return }
      self.lock.lock()
      self.isBackgrounded = false
      self.lock.unlock()
      self.recoveryQueue.async { [weak self] in
        _ = self?.verifyAndRecoverListener(forceProbe: true)
      }
    }
    let activeObs = nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: nil
    ) { [weak self] _ in
      guard let self = self else { return }
      self.lock.lock()
      self.isBackgrounded = false
      let needsCheck = self.wasBackgroundedSinceCheck || (self.port != 0 && !self.isListenerHealthy)
      self.lock.unlock()
      if needsCheck {
        self.recoveryQueue.async { [weak self] in
          _ = self?.verifyAndRecoverListener(forceProbe: true)
        }
      }
    }
    lifecycleObservers = [bgObs, fgObs, activeObs]
  }

  func stop() {
    for obs in lifecycleObservers {
      NotificationCenter.default.removeObserver(obs)
    }
    lifecycleObservers.removeAll()

    startLock.lock()
    defer { startLock.unlock() }
    lock.lock()
    let oldListener = self.listener
    self.listener = nil
    self.port = 0
    self.isListenerHealthy = false
    lock.unlock()
    oldListener?.stateUpdateHandler = nil
    oldListener?.newConnectionHandler = nil
    oldListener?.cancel()
  }

  private func probeLoopbackHealth(port: UInt16, timeoutMs: Int32 = 250) -> Bool {
    guard port != 0 else { return false }
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }

    var nosig: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &nosig, socklen_t(MemoryLayout<Int32>.size))

    let flags = fcntl(fd, F_GETFL, 0)
    if flags >= 0 {
      _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK)
    }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")

    let connectRes = withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }

    if connectRes < 0 && errno != EINPROGRESS {
      return false
    }

    if connectRes < 0 {
      var pfd = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
      let pollRes = poll(&pfd, 1, timeoutMs)
      guard pollRes > 0 else { return false }
      var soErr: Int32 = 0
      var soLen = socklen_t(MemoryLayout<Int32>.size)
      if getsockopt(fd, SOL_SOCKET, SO_ERROR, &soErr, &soLen) != 0 || soErr != 0 {
        return false
      }
    }

    let probeReq = "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
    let sent = probeReq.withCString { cstr in
      Darwin.send(fd, cstr, strlen(cstr), 0)
    }
    guard sent > 0 else { return false }

    var readPfd = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    guard poll(&readPfd, 1, timeoutMs) > 0 else { return false }

    var buf = [UInt8](repeating: 0, count: 128)
    let n = Darwin.recv(fd, &buf, buf.count, 0)
    guard n > 0, let resp = String(bytes: buf[0..<n], encoding: .utf8) else { return false }
    return resp.contains("200 OK")
  }

  func verifyAndRecoverListener(forceProbe: Bool) -> (port: UInt16, restarted: Bool) {
    lock.lock()
    let currentPort = self.port
    let healthy = self.isListenerHealthy && self.listener != nil
    let prevRestarts = self.statListenerRestarts
    self.wasBackgroundedSinceCheck = false
    lock.unlock()

    if currentPort == 0 || !healthy {
      // Pass forceRestart: false so concurrent callers reuse a listener another thread just started
      let newPort = ensureStarted(forceRestart: false)
      lock.lock()
      let didRestart = self.statListenerRestarts > prevRestarts
      lock.unlock()
      return (newPort, didRestart)
    }

    if forceProbe && !probeLoopbackHealth(port: currentPort) {
      let newPort = ensureStarted(forceRestart: true, onlyIfPortEquals: currentPort)
      lock.lock()
      let didRestart = self.statListenerRestarts > prevRestarts
      lock.unlock()
      return (newPort, didRestart)
    }

    return (currentPort, false)
  }

  func ensureServerHealthy() -> [String: Any] {
    let result = verifyAndRecoverListener(forceProbe: true)
    lock.lock()
    let restarts = self.statListenerRestarts
    let gen = self.serverGeneration
    let healthy = self.isListenerHealthy
    lock.unlock()
    return [
      "port": Int(result.port),
      "restarted": result.restarted,
      "restarts": restarts,
      "serverGen": gen,
      "listenerHealthy": healthy,
    ]
  }

  func ensureStarted(forceRestart: Bool = false, onlyIfPortEquals: UInt16? = nil) -> UInt16 {
    startLock.lock()
    defer { startLock.unlock() }

    lock.lock()
    let hadPrevious = (self.listener != nil || self.serverGeneration > 0)
    if self.port != 0 && self.listener != nil && self.isListenerHealthy {
      if !forceRestart {
        let existing = self.port
        lock.unlock()
        return existing
      }
      if let expectedPort = onlyIfPortEquals, self.port != expectedPort {
        // Another thread already restarted the listener onto a fresh healthy port; reuse it
        let existing = self.port
        lock.unlock()
        return existing
      }
    }
    let oldListener = self.listener
    self.listener = nil
    self.port = 0
    self.isListenerHealthy = false
    lock.unlock()

    if let old = oldListener {
      old.stateUpdateHandler = nil
      old.newConnectionHandler = nil
      old.cancel()
    }

    let loopbackParams = NWParameters.tcp
    loopbackParams.allowLocalEndpointReuse = true
    loopbackParams.requiredInterfaceType = .loopback

    let fallbackParams = NWParameters.tcp
    fallbackParams.allowLocalEndpointReuse = true

    guard let nwListener = (try? NWListener(using: loopbackParams, on: .any))
            ?? (try? NWListener(using: fallbackParams, on: .any)) else {
      lock.lock()
      self.statListenerErrors += 1
      lock.unlock()
      return 0
    }

    let readySem = DispatchSemaphore(value: 0)
    var startedPort: UInt16 = 0
    var signaled = false

    nwListener.stateUpdateHandler = { [weak self, weak nwListener] state in
      guard let self = self else { return }
      switch state {
      case .ready:
        let readyPort = nwListener?.port?.rawValue ?? 0
        self.lock.lock()
        let wasSignaled = signaled
        if !wasSignaled {
          startedPort = readyPort
          signaled = true
        } else if self.listener === nwListener {
          self.isListenerHealthy = true
          if readyPort != 0 {
            self.port = readyPort
          }
        }
        self.lock.unlock()
        if !wasSignaled {
          readySem.signal()
        }
      case .waiting:
        self.lock.lock()
        self.statListenerErrors += 1
        if self.listener === nwListener {
          self.isListenerHealthy = false
        }
        self.lock.unlock()
      case .failed:
        self.lock.lock()
        self.statListenerErrors += 1
        let isCurrent = (self.listener === nwListener)
        let backgrounded = self.isBackgrounded
        let wasSignaled = signaled
        if !wasSignaled {
          signaled = true
        }
        if isCurrent {
          self.isListenerHealthy = false
          self.port = 0
          self.listener = nil
        }
        self.lock.unlock()
        nwListener?.cancel()
        if !wasSignaled {
          readySem.signal()
        } else if isCurrent && !backgrounded {
          self.recoveryQueue.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            _ = self?.ensureStarted(forceRestart: false)
          }
        }
      case .cancelled:
        self.lock.lock()
        let wasSignaled = signaled
        if !wasSignaled {
          signaled = true
        }
        if self.listener === nwListener {
          self.isListenerHealthy = false
          self.port = 0
          self.listener = nil
        }
        self.lock.unlock()
        if !wasSignaled {
          readySem.signal()
        }
      default:
        break
      }
    }

    nwListener.newConnectionHandler = { [weak self] connection in
      self?.handleConnection(connection)
    }

    nwListener.start(queue: networkQueue)
    _ = readySem.wait(timeout: .now() + 2.0)

    lock.lock()
    let resolvedPort = startedPort
    signaled = true
    lock.unlock()

    if resolvedPort == 0 {
      nwListener.stateUpdateHandler = nil
      nwListener.newConnectionHandler = nil
      nwListener.cancel()
      return 0
    }

    var notifyCallback: ((UInt16, Int) -> Void)? = nil
    var restartCount = 0

    lock.lock()
    self.listener = nwListener
    self.port = resolvedPort
    self.isListenerHealthy = true
    self.serverGeneration += 1
    if hadPrevious || forceRestart {
      self.statListenerRestarts += 1
      restartCount = self.statListenerRestarts
      notifyCallback = self.onServerRestarted
    }
    lock.unlock()

    if let cb = notifyCallback {
      cb(resolvedPort, restartCount)
    }
    return resolvedPort
  }

  @inline(__always)
  private func formatFogUrlTemplate(
    port: UInt16,
    fp: String,
    bfp: String,
    cb: Int,
    v: Int,
    sg: Int
  ) -> String {
    return "http://127.0.0.1:\(port)/fog/{z}/{x}/{y}.png?v=\(fp)-\(bfp)-\(cb)-\(v)-g\(sg)"
  }

  func currentUrlTemplate() -> String {
    let p = ensureStarted()
    guard p != 0 else { return "" }
    lock.lock()
    let v = version
    let fp = activitiesFingerprint
    let bfp = blocksFingerprint
    let cb = clearCompletedBlocks ? 1 : 0
    let sg = serverGeneration
    lock.unlock()
    return formatFogUrlTemplate(port: p, fp: fp, bfp: bfp, cb: cb, v: v, sg: sg)
  }

  func currentTrackUrlTemplate() -> String {
    let p = ensureStarted()
    guard p != 0 else { return "" }
    lock.lock()
    let v = version
    let fp = activitiesFingerprint
    let sk = trackStyleKey
    let sg = serverGeneration
    lock.unlock()
    return "http://127.0.0.1:\(p)/tracks/{z}/{x}/{y}.png?v=\(fp)-\(sk)-\(v)-g\(sg)"
  }

  func currentCityStreetsUrlTemplate() -> String {
    let p = ensureStarted()
    guard p != 0 else { return "" }
    lock.lock()
    let empty = cityCovered.isEmpty && cityUncovered.isEmpty
    let gen = cityStreetsGen
    let sg = serverGeneration
    lock.unlock()
    if empty { return "" }
    return "http://127.0.0.1:\(p)/city-streets/{z}/{x}/{y}.png?v=\(gen)-g\(sg)"
  }

  func setTrackStyle(hexColor: String, opacity: Double) -> String {
    var clean = hexColor.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.hasPrefix("#") { clean.removeFirst() }
    var rgb: UInt64 = 0xf97316
    if clean.count == 6, let parsed = UInt64(clean, radix: 16) {
      rgb = parsed
    }
    let r = UInt8((rgb >> 16) & 0xFF)
    let g = UInt8((rgb >> 8) & 0xFF)
    let b = UInt8(rgb & 0xFF)
    let a = UInt8(max(10, min(255, Int(opacity * 255.0))))
    let nextKey = String(format: "%02x%02x%02x-%02x", r, g, b, a)

    let p = ensureStarted()
    guard p != 0 else { return "" }
    lock.lock()
    if self.trackStyleKey == nextKey {
      let v = self.version
      let fp = self.activitiesFingerprint
      let sg = self.serverGeneration
      lock.unlock()
      return "http://127.0.0.1:\(p)/tracks/{z}/{x}/{y}.png?v=\(fp)-\(nextKey)-\(v)-g\(sg)"
    }
    self.trackR = r
    self.trackG = g
    self.trackB = b
    self.trackOpacity = a
    self.trackStyleKey = nextKey
    self.version += 1
    let v = self.version
    let fp = self.activitiesFingerprint
    let sg = self.serverGeneration
    lock.unlock()
    trackTileCache.removeAllObjects()
    return "http://127.0.0.1:\(p)/tracks/{z}/{x}/{y}.png?v=\(fp)-\(nextKey)-\(v)-g\(sg)"
  }

  func getDebugStats() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    let r = max(1, statRendered)
    return [
      "tracks": activities.count,
      "points": statTotalPoints,
      "setActMs": round(statSetActivitiesMs * 10) / 10,
      "req": statRequests,
      "ram": statRamHits,
      "disk": statDiskHits,
      "empty": statEmptyHits,
      "ren": statRendered,
      "err": statSendErrors,
      "reqErr": statRequestErrors,
      "listenerErr": statListenerErrors,
      "restarts": statListenerRestarts,
      "listenerHealthy": isListenerHealthy,
      "serverGen": serverGeneration,
      "avgMs": statRendered > 0 ? round((statSumRenderMs / Double(r)) * 10) / 10 : 0,
      "maxMs": round(statMaxRenderMs * 10) / 10,
      "clipMs": statRendered > 0 ? round((statSumClipMs / Double(r)) * 10) / 10 : 0,
      "drawMs": statRendered > 0 ? round((statSumDrawMs / Double(r)) * 10) / 10 : 0,
      "encMs": statRendered > 0 ? round((statSumEncodeMs / Double(r)) * 10) / 10 : 0,
      "port": Int(port),
      "fp": activitiesFingerprint,
    ]
  }

  func setActivities(_ rawTracks: [[[Double]]]) -> String {
    let t0 = CFAbsoluteTimeGetCurrent()
    var parsed = [MercatorPolyline]()
    parsed.reserveCapacity(rawTracks.count)
    var totalPts = 0
    for track in rawTracks {
      if let poly = buildMercatorPolyline(from: track) {
        parsed.append(poly)
        totalPts += poly.xs.count
      }
    }

    let nextFp = computeActivitiesFingerprint(parsed)
    let parseMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
    let p = ensureStarted()

    lock.lock()
    self.statTotalPoints = totalPts
    self.statSetActivitiesMs = parseMs
    let bfp = self.blocksFingerprint
    let cb = self.clearCompletedBlocks ? 1 : 0
    let sg = self.serverGeneration
    if nextFp == self.activitiesFingerprint && !self.activities.isEmpty {
      let v = self.version
      lock.unlock()
      guard p != 0 else { return "" }
      return formatFogUrlTemplate(port: p, fp: nextFp, bfp: bfp, cb: cb, v: v, sg: sg)
    }
    self.activities = parsed
    self.activitiesFingerprint = nextFp
    self.version += 1
    let v = self.version
    lock.unlock()

    tileCache.removeAllObjects()
    trackTileCache.removeAllObjects()

    let fpDir = diskCacheRoot.appendingPathComponent("\(nextFp)-\(bfp)-\(cb)", isDirectory: true)
    let trackFpDir = trackDiskCacheRoot.appendingPathComponent(nextFp, isDirectory: true)
    diskQueue.async { [diskCacheRoot, trackDiskCacheRoot] in
      let fm = FileManager.default
      try? fm.createDirectory(at: fpDir, withIntermediateDirectories: true)
      try? fm.createDirectory(at: trackFpDir, withIntermediateDirectories: true)
      if let entries = try? fm.contentsOfDirectory(at: diskCacheRoot, includingPropertiesForKeys: nil) {
        for entry in entries where !entry.lastPathComponent.hasPrefix(nextFp) {
          try? fm.removeItem(at: entry)
        }
      }
      if let entries = try? fm.contentsOfDirectory(at: trackDiskCacheRoot, includingPropertiesForKeys: nil) {
        for entry in entries where !entry.lastPathComponent.hasPrefix(nextFp) {
          try? fm.removeItem(at: entry)
        }
      }
    }

    guard p != 0 else { return "" }
    return formatFogUrlTemplate(port: p, fp: nextFp, bfp: bfp, cb: cb, v: v, sg: sg)
  }

  func setClearCompletedBlocks(_ enabled: Bool) -> String {
    let p = ensureStarted()
    guard p != 0 else { return "" }
    lock.lock()
    if self.clearCompletedBlocks == enabled {
      let v = self.version
      let fp = self.activitiesFingerprint
      let bfp = self.blocksFingerprint
      let cb = enabled ? 1 : 0
      let sg = self.serverGeneration
      lock.unlock()
      return formatFogUrlTemplate(port: p, fp: fp, bfp: bfp, cb: cb, v: v, sg: sg)
    }
    self.clearCompletedBlocks = enabled
    self.version += 1
    let v = self.version
    let fp = self.activitiesFingerprint
    let bfp = self.blocksFingerprint
    let cb = enabled ? 1 : 0
    let sg = self.serverGeneration
    lock.unlock()
    tileCache.removeAllObjects()
    return formatFogUrlTemplate(port: p, fp: fp, bfp: bfp, cb: cb, v: v, sg: sg)
  }

  func setHistoricalCompletedBlocks(_ rawBlocks: [[[Double]]]) -> String {
    var parsed = [MercatorPolyline]()
    parsed.reserveCapacity(min(rawBlocks.count, 5000))
    for ring in rawBlocks.prefix(5000) {
      if let poly = buildMercatorPolyline(from: ring), poly.xs.count >= 3 {
        parsed.append(poly)
      }
    }
    let nextBfp = parsed.isEmpty ? "noblocks" : computeActivitiesFingerprint(parsed)
    let p = ensureStarted()
    guard p != 0 else { return "" }

    lock.lock()
    if self.blocksFingerprint == nextBfp && self.historicalCompletedBlocks.count == parsed.count {
      let v = self.version
      let fp = self.activitiesFingerprint
      let cb = self.clearCompletedBlocks ? 1 : 0
      let sg = self.serverGeneration
      lock.unlock()
      return formatFogUrlTemplate(port: p, fp: fp, bfp: nextBfp, cb: cb, v: v, sg: sg)
    }
    self.historicalCompletedBlocks = parsed
    self.blocksFingerprint = nextBfp
    self.version += 1
    let v = self.version
    let fp = self.activitiesFingerprint
    let cb = self.clearCompletedBlocks ? 1 : 0
    let sg = self.serverGeneration
    lock.unlock()

    tileCache.removeAllObjects()
    let keepPrefix = "\(fp)-\(nextBfp)-"
    diskQueue.async { [diskCacheRoot] in
      let fm = FileManager.default
      if let entries = try? fm.contentsOfDirectory(at: diskCacheRoot, includingPropertiesForKeys: nil) {
        for entry in entries {
          let name = entry.lastPathComponent
          if name.hasPrefix("\(fp)-") && !name.hasPrefix(keepPrefix) {
            try? fm.removeItem(at: entry)
          }
        }
      }
    }
    return formatFogUrlTemplate(port: p, fp: fp, bfp: nextBfp, cb: cb, v: v, sg: sg)
  }

  func setLiveState(
    liveTrail rawTrail: [[Double]],
    livePosition rawPos: [Double]?,
    completedBlocks rawBlocks: [[[Double]]]
  ) -> String {
    let parsedTrail = buildMercatorPolyline(from: rawTrail)
    let parsedPos: (Double, Double)? = {
      guard let p = rawPos, p.count >= 2 else { return nil }
      return (lngToNormX(p[0]), latToNormY(p[1]))
    }()
    var parsedBlocks = [MercatorPolyline]()
    parsedBlocks.reserveCapacity(rawBlocks.count)
    for ring in rawBlocks {
      if let poly = buildMercatorPolyline(from: ring) {
        parsedBlocks.append(poly)
      }
    }

    let p = ensureStarted()
    lock.lock()
    self.liveTrail = parsedTrail
    self.livePosition = parsedPos
    self.completedBlocks = parsedBlocks
    self.version += 1
    let v = self.version
    let fp = self.activitiesFingerprint
    let bfp = self.blocksFingerprint
    let cb = self.clearCompletedBlocks ? 1 : 0
    let sg = self.serverGeneration
    lock.unlock()

    tileCache.removeAllObjects()
    guard p != 0 else { return "" }
    return formatFogUrlTemplate(port: p, fp: fp, bfp: bfp, cb: cb, v: v, sg: sg)
  }

  func setCityStreets(covered rawCovered: [[[Double]]], uncovered rawUncovered: [[[Double]]]) -> String {
    var parsedCovered = [MercatorPolyline]()
    parsedCovered.reserveCapacity(rawCovered.count)
    for line in rawCovered {
      if let poly = buildMercatorPolyline(from: line) {
        parsedCovered.append(poly)
      }
    }
    var parsedUncovered = [MercatorPolyline]()
    parsedUncovered.reserveCapacity(rawUncovered.count)
    for line in rawUncovered {
      if let poly = buildMercatorPolyline(from: line) {
        parsedUncovered.append(poly)
      }
    }

    let p = ensureStarted()
    lock.lock()
    self.cityCovered = parsedCovered
    self.cityUncovered = parsedUncovered
    self.cityStreetsGen += 1
    let gen = self.cityStreetsGen
    let sg = self.serverGeneration
    lock.unlock()

    cityTileCache.removeAllObjects()
    if p == 0 || (parsedCovered.isEmpty && parsedUncovered.isEmpty) {
      return ""
    }
    return "http://127.0.0.1:\(p)/city-streets/{z}/{x}/{y}.png?v=\(gen)-g\(sg)"
  }

  func clearCityStreets() {
    lock.lock()
    self.cityCovered = []
    self.cityUncovered = []
    self.cityStreetsGen += 1
    lock.unlock()
    cityTileCache.removeAllObjects()
  }

  private func sendAndClose(_ connection: NWConnection, data: Data, trackError: Bool = true) {
    connection.send(
      content: data,
      contentContext: .finalMessage,
      isComplete: true,
      completion: .contentProcessed { [weak self] sendErr in
        if let sendErr = sendErr {
          if trackError {
            self?.lock.lock()
            self?.statSendErrors += 1
            self?.lock.unlock()
          }
          let _ = sendErr
          connection.cancel()
          return
        }
        // NEVER call connection.cancel() immediately after .contentProcessed — that emits a TCP RST
        // before NSURLSession drains the loopback receive buffer and drops tiles as blank squares.
        // Wait for the client's graceful FIN/EOF after .finalMessage, then release the connection.
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { _, _, _, _ in
          connection.cancel()
        }
      }
    )
  }

  private func handleConnection(_ connection: NWConnection) {
    connection.stateUpdateHandler = { state in
      if case .failed = state {
        connection.cancel()
      }
    }
    connection.start(queue: networkQueue)
    receiveRequest(connection: connection, buffer: Data())
  }

  private func receiveRequest(connection: NWConnection, buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, isComplete, error in
      guard let self = self else {
        connection.cancel()
        return
      }
      if error != nil {
        self.lock.lock()
        self.statRequestErrors += 1
        self.lock.unlock()
        connection.cancel()
        return
      }

      var nextBuffer = buffer
      if let chunk = data, !chunk.isEmpty {
        nextBuffer.append(chunk)
      }

      // Guard against oversized or malformed requests
      if nextBuffer.count > 16_384 {
        connection.cancel()
        return
      }

      let headerEnd = Data([13, 10, 13, 10]) // \r\n\r\n
      let lineEnd = Data([13, 10]) // \r\n
      let hasFullHeaders = nextBuffer.range(of: headerEnd) != nil
      let hasRequestLine = nextBuffer.range(of: lineEnd) != nil

      if !hasFullHeaders {
        if isComplete {
          guard hasRequestLine else {
            connection.cancel()
            return
          }
        } else {
          self.receiveRequest(connection: connection, buffer: nextBuffer)
          return
        }
      }

      self.processHttpRequest(connection: connection, requestData: nextBuffer)
    }
  }

  private func processHttpRequest(connection: NWConnection, requestData: Data) {
    guard let req = String(data: requestData, encoding: .utf8),
          let firstLine = req.split(separator: "\r\n", maxSplits: 1).first else {
      connection.cancel()
      return
    }
    let parts = firstLine.split(separator: " ")
    guard parts.count >= 2 else {
      connection.cancel()
      return
    }
    let method = parts[0]
    guard method == "GET" || method == "HEAD" else {
      let resp = "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
      sendAndClose(connection, data: Data(resp.utf8), trackError: false)
      return
    }

    let pathOnly = parts[1].split(separator: "?", maxSplits: 1).first ?? parts[1]

    // Fast loopback health check — bypasses renderQueue so probes never block behind tile bursts
    if pathOnly == "/health" {
      let body = method == "HEAD" ? "" : "ok"
      let resp = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n\(body)"
      sendAndClose(connection, data: Data(resp.utf8), trackError: false)
      return
    }

    let segments = pathOnly.split(separator: "/")
    guard segments.count == 4,
          (segments[0] == "fog" || segments[0] == "tracks" || segments[0] == "city-streets"),
          let z = Int(segments[1]),
          let x = Int(segments[2]),
          let yStr = segments[3].split(separator: ".").first,
          let y = Int(yStr) else {
      let notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
      sendAndClose(connection, data: Data(notFound.utf8), trackError: false)
      return
    }

    let endpoint = String(segments[0])
    let isHead = (method == "HEAD")

    renderQueue.async { [weak self] in
      guard let self = self else {
        connection.cancel()
        return
      }
      self.renderSemaphore.wait()
      let rendered: (data: Data, cacheable: Bool)
      if endpoint == "tracks" {
        rendered = self.renderTracksTilePNG(z: z, x: x, y: y)
      } else if endpoint == "city-streets" {
        rendered = self.renderCityStreetsTilePNG(z: z, x: x, y: y)
      } else {
        rendered = self.renderTilePNG(z: z, x: x, y: y)
      }
      self.renderSemaphore.signal()

      let cacheHeader = rendered.cacheable ? "public, max-age=86400" : "no-store"
      let header = "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: \(rendered.data.count)\r\nCache-Control: \(cacheHeader)\r\nConnection: close\r\n\r\n"
      var response = Data(header.utf8)
      if !isHead {
        response.append(rendered.data)
      }
      self.sendAndClose(connection, data: response, trackError: true)
    }
  }

  private func renderTilePNG(z: Int, x: Int, y: Int) -> (data: Data, cacheable: Bool) {
    let tStart = CFAbsoluteTimeGetCurrent()
    lock.lock()
    statRequests += 1
    let v = version
    let fp = activitiesFingerprint
    let bfp = blocksFingerprint
    let acts = activities
    let trail = liveTrail
    let livePt = livePosition
    let blocks = completedBlocks
    let histBlocks = historicalCompletedBlocks
    let fillEnclosedBlocks = clearCompletedBlocks
    lock.unlock()

    let cbFlag = fillEnclosedBlocks ? 1 : 0
    let isLiveDirty = (trail != nil || livePt != nil || !blocks.isEmpty)
    let isCacheable = !acts.isEmpty && !isLiveDirty
    let cacheKey = "\(fp)-\(bfp)-\(cbFlag)-\(v)/\(z)/\(x)/\(y)" as NSString
    if let cached = tileCache.object(forKey: cacheKey) {
      lock.lock()
      statRamHits += 1
      lock.unlock()
      return (cached as Data, isCacheable)
    }

    let diskFile: URL? = (isLiveDirty || acts.isEmpty)
      ? nil
      : diskCacheRoot
          .appendingPathComponent("\(fp)-\(bfp)-\(cbFlag)", isDirectory: true)
          .appendingPathComponent("\(z)_\(x)_\(y).png")

    if let file = diskFile, let diskData = try? Data(contentsOf: file), !diskData.isEmpty {
      tileCache.setObject(diskData as NSData, forKey: cacheKey)
      lock.lock()
      statDiskHits += 1
      lock.unlock()
      return (diskData, isCacheable)
    }

    let n = pow(2.0, Double(z))
    let invN = 1.0 / n
    let tileMinX = Double(x) * invN
    let tileMaxX = Double(x + 1) * invN
    let tileMinY = Double(y) * invN
    let tileMaxY = Double(y + 1) * invN

    let worldPx = Double(kTileSize) * n
    let centerLatRad = atan(sinh(Double.pi * (1.0 - 2.0 * (Double(y) + 0.5) * invN)))
    let metersPerPx = max(0.05, (kEarthCircumferenceM * cos(centerLatRad)) / worldPx)
    let strokePx = max(4.0, min(96.0, kClearCorridorMeters / metersPerPx))
    let rOuter = Float(strokePx * 0.60)
    let rInner = max(1.0, Float(strokePx * 0.44))

    // Use meter-based padding (~180m) so completed city blocks crossing tile edges stay
    // 100% enclosed inside the flood-fill grid even at z16–z18 (e.g. Barcelona Eixample).
    let padPx: Double = fillEnclosedBlocks && z >= 12
      ? max(64.0, min(512.0, ceil(180.0 / metersPerPx)))
      : 0.0
    let marginNorm = (Double(rOuter) + padPx + 2.0) / worldPx
    let hitMinX = tileMinX - marginNorm
    let hitMaxX = tileMaxX + marginNorm
    let hitMinY = tileMinY - marginNorm
    let hitMaxY = tileMaxY + marginNorm

    let tClipStart = CFAbsoluteTimeGetCurrent()
    var intersectingTracks = [MercatorPolyline]()
    for act in acts {
      if act.maxX >= hitMinX && act.minX <= hitMaxX && act.maxY >= hitMinY && act.minY <= hitMaxY {
        intersectingTracks.append(act)
      }
    }
    if let t = trail, t.maxX >= hitMinX && t.minX <= hitMaxX && t.maxY >= hitMinY && t.minY <= hitMaxY {
      intersectingTracks.append(t)
    }

    let hasLivePt: Bool = {
      guard let pt = livePt else { return false }
      return pt.0 >= hitMinX && pt.0 <= hitMaxX && pt.1 >= hitMinY && pt.1 <= hitMaxY
    }()

    var intersectingBlocks = [MercatorPolyline]()
    if fillEnclosedBlocks && !histBlocks.isEmpty {
      for poly in histBlocks {
        if poly.maxX >= tileMinX && poly.minX <= tileMaxX && poly.maxY >= tileMinY && poly.minY <= tileMaxY {
          intersectingBlocks.append(poly)
        }
      }
    }
    if !blocks.isEmpty {
      for poly in blocks {
        if poly.maxX >= tileMinX && poly.minX <= tileMaxX && poly.maxY >= tileMinY && poly.minY <= tileMaxY {
          intersectingBlocks.append(poly)
        }
      }
    }

    if intersectingTracks.isEmpty && !hasLivePt && intersectingBlocks.isEmpty {
      lock.lock()
      statEmptyHits += 1
      lock.unlock()
      return (emptyFogPNG, isCacheable)
    }

    let scalePx = Double(kTileSize) * n
    let originPxX = Double(x * kTileSize)
    let originPxY = Double(y * kTileSize)

    // Collect deduplicated tile-local segments (quantized to 2px grid so 100 repeated walks on the same street draw ONCE!)
    var seenSegs = Set<UInt64>()
    seenSegs.reserveCapacity(256)
    var segs = [(Float, Float, Float, Float)]()
    segs.reserveCapacity(256)

    for poly in intersectingTracks {
      let count = poly.xs.count
      guard count >= 2 else { continue }
      for i in 1..<count {
        let x0 = poly.xs[i - 1]
        let y0 = poly.ys[i - 1]
        let x1 = poly.xs[i]
        let y1 = poly.ys[i]

        let segMinX = min(x0, x1)
        let segMaxX = max(x0, x1)
        let segMinY = min(y0, y1)
        let segMaxY = max(y0, y1)
        if segMaxX < hitMinX || segMinX > hitMaxX || segMaxY < hitMinY || segMinY > hitMaxY {
          continue
        }

        let px0 = Float(x0 * scalePx - originPxX)
        let py0 = Float(y0 * scalePx - originPxY)
        let px1 = Float(x1 * scalePx - originPxX)
        let py1 = Float(y1 * scalePx - originPxY)

        // Quantize endpoints to 2px bins across [-640, +3454] px (11-bit coords = 44-bit key)
        // so segments inside the dynamic high-zoom padding zone never clamp or distort.
        let qx0 = UInt64(max(0, min(2047, Int((px0 + 640) * 0.5))))
        let qy0 = UInt64(max(0, min(2047, Int((py0 + 640) * 0.5))))
        let qx1 = UInt64(max(0, min(2047, Int((px1 + 640) * 0.5))))
        let qy1 = UInt64(max(0, min(2047, Int((py1 + 640) * 0.5))))
        let pA = (qx0 << 11) | qy0
        let pB = (qx1 << 11) | qy1
        let key = pA <= pB ? ((pA << 22) | pB) : ((pB << 22) | pA)
        if seenSegs.insert(key).inserted {
          segs.append((px0, py0, px1, py1))
        }
      }
    }
    let clipMs = (CFAbsoluteTimeGetCurrent() - tClipStart) * 1000.0

    if segs.isEmpty && !hasLivePt && intersectingBlocks.isEmpty {
      lock.lock()
      statEmptyHits += 1
      lock.unlock()
      return (emptyFogPNG, isCacheable)
    }

    // Pure-Swift O(pixels) capsule rasterization into 256x256 mask + road-verified polygon fill
    let tDrawStart = CFAbsoluteTimeGetCurrent()
    var mask = [UInt8](repeating: 0, count: kTilePixels)
    mask.withUnsafeMutableBufferPointer { maskBuf in
      let maskPtr = maskBuf.baseAddress!
      for (x0, y0, x1, y1) in segs {
        rasterizeCapsule(mask: maskPtr, x0: x0, y0: y0, x1: x1, y1: y1, rInner: rInner, rOuter: rOuter)
      }
      if let pt = livePt, hasLivePt {
        let cx = Float(pt.0 * scalePx - originPxX)
        let cy = Float(pt.1 * scalePx - originPxY)
        rasterizeCapsule(mask: maskPtr, x0: cx, y0: cy, x1: cx, y1: cy, rInner: rInner * 1.15, rOuter: rOuter * 1.15)
      }
      // 100% road-verified completed city blocks (scanline odd-even fill directly into mask)
      if !intersectingBlocks.isEmpty {
        var nodesX = [Float]()
        nodesX.reserveCapacity(32)
        for poly in intersectingBlocks {
          let count = poly.xs.count
          guard count >= 3 else { continue }
          let pMinY = max(0, Int(floor(poly.minY * scalePx - originPxY)) - 1)
          let pMaxY = min(kTileSize - 1, Int(ceil(poly.maxY * scalePx - originPxY)) + 1)
          if pMinY > pMaxY { continue }
          for py in pMinY...pMaxY {
            let fy = Float(py) + 0.5
            nodesX.removeAll(keepingCapacity: true)
            var j = count - 1
            for i in 0..<count {
              let yi = Float(poly.ys[i] * scalePx - originPxY)
              let yj = Float(poly.ys[j] * scalePx - originPxY)
              if (yi < fy && yj >= fy) || (yj < fy && yi >= fy) {
                let xi = Float(poly.xs[i] * scalePx - originPxX)
                let xj = Float(poly.xs[j] * scalePx - originPxX)
                let ix = xi + ((fy - yi) / (yj - yi)) * (xj - xi)
                nodesX.append(ix)
              }
              j = i
            }
            if nodesX.count < 2 { continue }
            nodesX.sort()
            let row = py * kTileSize
            var k = 0
            while k + 1 < nodesX.count {
              let xStart = max(0, Int(floor(nodesX[k])) - 1)
              let xEnd = min(kTileSize - 1, Int(ceil(nodesX[k + 1])) + 1)
              if xStart <= xEnd {
                for px in xStart...xEnd {
                  maskPtr[row + px] = 255
                }
              }
              k += 2
            }
          }
        }
      }
    }

    // Clear enclosed city blocks (e.g. Barcelona Eixample courtyards) where all surrounding streets are already covered.
    // Runs on an adaptive downsampled padded grid (bounded to ~130x130 cells, <0.4ms per tile).
    if fillEnclosedBlocks && z >= 12 && !segs.isEmpty {
      let targetTotalPx = Double(kTileSize) + padPx * 2.0
      let stepPx: Float = max(4.0, Float(ceil(targetTotalPx / 128.0)))
      let stepPxInt = Int(stepPx)
      let padCells = Int(ceil(padPx / Double(stepPx)))
      let tileCells = Int(ceil(Double(kTileSize) / Double(stepPx)))
      let gridN = tileCells + padCells * 2
      let totalCells = gridN * gridN
      var grid = [UInt8](repeating: 0, count: totalCells) // 0=fog, 1=cleared, 2=exterior fog
      // Keep the grid barrier strictly inside rInner (the mask==255 core) so the inner soft-feather
      // ring belongs to the pocket and gets completely wiped when a completed block clears.
      let rCell = max(0.75, (rInner - 1.0) / stepPx)
      let rCellSq = rCell * rCell

      for (x0, y0, x1, y1) in segs {
        let gx0 = x0 / stepPx + Float(padCells)
        let gy0 = y0 / stepPx + Float(padCells)
        let gx1 = x1 / stepPx + Float(padCells)
        let gy1 = y1 / stepPx + Float(padCells)
        let minGX = max(0, Int(floor(min(gx0, gx1) - rCell)))
        let maxGX = min(gridN - 1, Int(ceil(max(gx0, gx1) + rCell)))
        let minGY = max(0, Int(floor(min(gy0, gy1) - rCell)))
        let maxGY = min(gridN - 1, Int(ceil(max(gy0, gy1) + rCell)))
        if minGX > maxGX || minGY > maxGY { continue }

        let dx = gx1 - gx0
        let dy = gy1 - gy0
        let lenSq = dx * dx + dy * dy
        let invLenSq: Float = lenSq > 1e-5 ? (1.0 / lenSq) : 0.0

        for cy in minGY...maxGY {
          let fy = Float(cy) + 0.5
          let row = cy * gridN
          let py0 = fy - gy0
          for cx in minGX...maxGX {
            let idx = row + cx
            if grid[idx] == 1 { continue }
            let fx = Float(cx) + 0.5
            let px0 = fx - gx0
            let t = lenSq > 1e-5 ? max(0.0, min(1.0, (px0 * dx + py0 * dy) * invLenSq)) : 0.0
            let ex = gx0 + dx * t - fx
            let ey = gy0 + dy * t - fy
            if ex * ex + ey * ey <= rCellSq {
              grid[idx] = 1
            }
          }
        }
      }

      // Flood-fill from outer border of the padded grid to mark all open/unbounded fog as 2
      var queue = [Int]()
      queue.reserveCapacity(totalCells / 2)
      for i in 0..<gridN {
        let top = i
        let bot = (gridN - 1) * gridN + i
        let left = i * gridN
        let right = i * gridN + (gridN - 1)
        if grid[top] == 0 { grid[top] = 2; queue.append(top) }
        if grid[bot] == 0 { grid[bot] = 2; queue.append(bot) }
        if grid[left] == 0 { grid[left] = 2; queue.append(left) }
        if grid[right] == 0 { grid[right] = 2; queue.append(right) }
      }
      var qHead = 0
      while qHead < queue.count {
        let cur = queue[qHead]
        qHead += 1
        let cx = cur % gridN
        let cy = cur / gridN
        if cx > 0 && grid[cur - 1] == 0 { grid[cur - 1] = 2; queue.append(cur - 1) }
        if cx + 1 < gridN && grid[cur + 1] == 0 { grid[cur + 1] = 2; queue.append(cur + 1) }
        if cy > 0 && grid[cur - gridN] == 0 { grid[cur - gridN] = 2; queue.append(cur - gridN) }
        if cy + 1 < gridN && grid[cur + gridN] == 0 { grid[cur + gridN] = 2; queue.append(cur + gridN) }
      }

      // Only clear true single completed city blocks (including 45°-rotated Barcelona Eixample
      // blocks whose interior ~82m x 82m fog pocket has a ~116m axis-aligned bounding box):
      // enforce BOTH area <= 15,500 m² AND bounding-box width/height <= 175 m so multi-block
      // spans with unwalked interior streets (e.g. 2+ blocks wide, ~18k+ m² / ~210m+) stay fogged.
      let cellMeters = metersPerPx * Double(stepPx)
      let cellAreaM2 = max(1.0, cellMeters * cellMeters)
      let maxAreaM2 = 15_500.0
      let maxSpanM = 175.0
      var visited = [UInt8](repeating: 0, count: totalCells)

      for cy in padCells..<(padCells + tileCells) {
        for cx in padCells..<(padCells + tileCells) {
          let startIdx = cy * gridN + cx
          if grid[startIdx] != 0 || visited[startIdx] != 0 { continue }

          var comp = [Int]()
          comp.append(startIdx)
          visited[startIdx] = 1
          var minGX = cx
          var maxGX = cx
          var minGY = cy
          var maxGY = cy
          var head = 0
          while head < comp.count {
            let cur = comp[head]
            head += 1
            let x = cur % gridN
            let y = cur / gridN
            if x < minGX { minGX = x }
            if x > maxGX { maxGX = x }
            if y < minGY { minGY = y }
            if y > maxGY { maxGY = y }
            if x > 0 && grid[cur - 1] == 0 && visited[cur - 1] == 0 { visited[cur - 1] = 1; comp.append(cur - 1) }
            if x + 1 < gridN && grid[cur + 1] == 0 && visited[cur + 1] == 0 { visited[cur + 1] = 1; comp.append(cur + 1) }
            if y > 0 && grid[cur - gridN] == 0 && visited[cur - gridN] == 0 { visited[cur - gridN] = 1; comp.append(cur - gridN) }
            if y + 1 < gridN && grid[cur + gridN] == 0 && visited[cur + gridN] == 0 { visited[cur + gridN] = 1; comp.append(cur + gridN) }
          }

          let areaM2 = Double(comp.count) * cellAreaM2
          let widthM = Double(maxGX - minGX + 1) * cellMeters
          let heightM = Double(maxGY - minGY + 1) * cellMeters
          if areaM2 <= maxAreaM2 && widthM <= maxSpanM && heightM <= maxSpanM {
            // Overlap 2px beyond each grid cell into the surrounding road's mask==255 core
            // so zero serrated/postage-stamp feather border remains around cleared blocks.
            for cell in comp {
              let gx = (cell % gridN) - padCells
              let gy = (cell / gridN) - padCells
              if gx < -1 || gx > tileCells || gy < -1 || gy > tileCells { continue }
              let pyStart = max(0, gy * stepPxInt - 2)
              let pyEnd = min(kTileSize - 1, (gy + 1) * stepPxInt + 1)
              let pxStart = max(0, gx * stepPxInt - 2)
              let pxEnd = min(kTileSize - 1, (gx + 1) * stepPxInt + 1)
              if pyStart > pyEnd || pxStart > pxEnd { continue }
              for py in pyStart...pyEnd {
                let row = py * kTileSize
                for px in pxStart...pxEnd {
                  mask[row + px] = 255
                }
              }
            }
          }
        }
      }
    }

    var outRGBA = cloudStraightRGBA
    outRGBA.withUnsafeMutableBufferPointer { outBuf in
      let outPtr = outBuf.baseAddress!
      mask.withUnsafeBufferPointer { maskBuf in
        let maskPtr = maskBuf.baseAddress!
        for i in 0..<kTilePixels {
          let m = maskPtr[i]
          if m == 0 { continue }
          let alphaIdx = i * 4 + 3
          if m == 255 {
            outPtr[alphaIdx] = 0
          } else {
            let keep = 255 - Int(m)
            outPtr[alphaIdx] = UInt8((Int(outPtr[alphaIdx]) * keep) >> 8)
          }
        }
      }
    }
    let drawMs = (CFAbsoluteTimeGetCurrent() - tDrawStart) * 1000.0

    let tEncStart = CFAbsoluteTimeGetCurrent()
    let pngData = outRGBA.withUnsafeBufferPointer { ptr in
      encodeFastPNGStraightRGBA(rgba: ptr.baseAddress!, width: kTileSize, height: kTileSize)
    }
    let encMs = (CFAbsoluteTimeGetCurrent() - tEncStart) * 1000.0
    let totalMs = (CFAbsoluteTimeGetCurrent() - tStart) * 1000.0

    lock.lock()
    statRendered += 1
    statSumRenderMs += totalMs
    if totalMs > statMaxRenderMs { statMaxRenderMs = totalMs }
    statSumClipMs += clipMs
    statSumDrawMs += drawMs
    statSumEncodeMs += encMs
    lock.unlock()

    tileCache.setObject(pngData as NSData, forKey: cacheKey)

    if let file = diskFile {
      diskQueue.async {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? pngData.write(to: file, options: .atomic)
      }
    }

    return (pngData, isCacheable)
  }

  /// Renders a 256x256 transparent RGBA PNG tile containing ONLY the historical activity tracks
  /// intersecting this viewport tile. Eliminates multi-megabyte GeoJSON serialization & GPU vertex
  /// bloat when users import 2,000+ routes across multiple cities.
  private func renderTracksTilePNG(z: Int, x: Int, y: Int) -> (data: Data, cacheable: Bool) {
    lock.lock()
    let fp = activitiesFingerprint
    let acts = activities
    let r = trackR
    let g = trackG
    let b = trackB
    let op = Int(trackOpacity)
    let sk = trackStyleKey
    lock.unlock()

    if acts.isEmpty { return (transparentTilePNG, false) }

    let cacheKey = "\(fp)-\(sk)/\(z)/\(x)/\(y)" as NSString
    if let cached = trackTileCache.object(forKey: cacheKey) {
      return (cached as Data, true)
    }

    let diskFile = trackDiskCacheRoot
      .appendingPathComponent("\(fp)-\(sk)", isDirectory: true)
      .appendingPathComponent("\(z)_\(x)_\(y).png")

    if let diskData = try? Data(contentsOf: diskFile), !diskData.isEmpty {
      trackTileCache.setObject(diskData as NSData, forKey: cacheKey)
      return (diskData, true)
    }

    let n = pow(2.0, Double(z))
    let invN = 1.0 / n
    let tileMinX = Double(x) * invN
    let tileMaxX = Double(x + 1) * invN
    let tileMinY = Double(y) * invN
    let tileMaxY = Double(y + 1) * invN

    let worldPx = Double(kTileSize) * n
    let rInner: Float = z >= 14 ? 1.35 : (z >= 11 ? 1.15 : 0.95)
    let rOuter: Float = rInner + 0.95
    let marginNorm = (Double(rOuter) + 2.0) / worldPx
    let hitMinX = tileMinX - marginNorm
    let hitMaxX = tileMaxX + marginNorm
    let hitMinY = tileMinY - marginNorm
    let hitMaxY = tileMaxY + marginNorm

    var intersectingTracks = [MercatorPolyline]()
    for act in acts {
      if act.maxX >= hitMinX && act.minX <= hitMaxX && act.maxY >= hitMinY && act.minY <= hitMaxY {
        intersectingTracks.append(act)
      }
    }
    if intersectingTracks.isEmpty {
      return (transparentTilePNG, true)
    }

    let scalePx = Double(kTileSize) * n
    let originPxX = Double(x * kTileSize)
    let originPxY = Double(y * kTileSize)

    var seenSegs = Set<UInt64>()
    seenSegs.reserveCapacity(256)
    var segs = [(Float, Float, Float, Float)]()
    segs.reserveCapacity(256)

    for poly in intersectingTracks {
      let count = poly.xs.count
      guard count >= 2 else { continue }
      for i in 1..<count {
        let x0 = poly.xs[i - 1]
        let y0 = poly.ys[i - 1]
        let x1 = poly.xs[i]
        let y1 = poly.ys[i]

        let segMinX = min(x0, x1)
        let segMaxX = max(x0, x1)
        let segMinY = min(y0, y1)
        let segMaxY = max(y0, y1)
        if segMaxX < hitMinX || segMinX > hitMaxX || segMaxY < hitMinY || segMinY > hitMaxY {
          continue
        }

        let px0 = Float(x0 * scalePx - originPxX)
        let py0 = Float(y0 * scalePx - originPxY)
        let px1 = Float(x1 * scalePx - originPxX)
        let py1 = Float(y1 * scalePx - originPxY)

        // Quantize to 1px bins for crisp anti-aliased streets while collapsing overlapping walks
        let qx0 = UInt64(max(0, min(511, Int(px0 + 128))))
        let qy0 = UInt64(max(0, min(511, Int(py0 + 128))))
        let qx1 = UInt64(max(0, min(511, Int(px1 + 128))))
        let qy1 = UInt64(max(0, min(511, Int(py1 + 128))))
        let pA = (qx0 << 9) | qy0
        let pB = (qx1 << 9) | qy1
        let key = pA <= pB ? ((pA << 18) | pB) : ((pB << 18) | pA)
        if seenSegs.insert(key).inserted {
          segs.append((px0, py0, px1, py1))
        }
      }
    }

    if segs.isEmpty {
      return (transparentTilePNG, true)
    }

    var mask = [UInt8](repeating: 0, count: kTilePixels)
    mask.withUnsafeMutableBufferPointer { maskBuf in
      let maskPtr = maskBuf.baseAddress!
      for (x0, y0, x1, y1) in segs {
        rasterizeCapsule(mask: maskPtr, x0: x0, y0: y0, x1: x1, y1: y1, rInner: rInner, rOuter: rOuter)
      }
    }

    var outRGBA = [UInt8](repeating: 0, count: kTilePixels * 4)
    outRGBA.withUnsafeMutableBufferPointer { outBuf in
      let outPtr = outBuf.baseAddress!
      mask.withUnsafeBufferPointer { maskBuf in
        let maskPtr = maskBuf.baseAddress!
        for i in 0..<kTilePixels {
          let m = Int(maskPtr[i])
          if m == 0 { continue }
          let idx = i * 4
          outPtr[idx + 0] = r
          outPtr[idx + 1] = g
          outPtr[idx + 2] = b
          outPtr[idx + 3] = UInt8((m * op) >> 8)
        }
      }
    }

    let pngData = outRGBA.withUnsafeBufferPointer { ptr in
      encodeFastPNGStraightRGBA(rgba: ptr.baseAddress!, width: kTileSize, height: kTileSize)
    }

    trackTileCache.setObject(pngData as NSData, forKey: cacheKey)
    diskQueue.async {
      try? FileManager.default.createDirectory(at: diskFile.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? pngData.write(to: diskFile, options: .atomic)
    }

    return (pngData, true)
  }

  /// Renders a 256x256 transparent RGBA PNG tile for the currently selected city's complete
  /// uncovered (slate gray) + covered (emerald green) street network. Spatial culling + 1px bin
  /// deduplication keeps RAM O(1) and rendering ~2ms per tile even for megacities with 100k+ streets.
  private func renderCityStreetsTilePNG(z: Int, x: Int, y: Int) -> (data: Data, cacheable: Bool) {
    lock.lock()
    let gen = cityStreetsGen
    let covered = cityCovered
    let uncovered = cityUncovered
    lock.unlock()

    if covered.isEmpty && uncovered.isEmpty { return (transparentTilePNG, false) }

    let cacheKey = "\(gen)/\(z)/\(x)/\(y)" as NSString
    if let cached = cityTileCache.object(forKey: cacheKey) {
      return (cached as Data, true)
    }

    let n = pow(2.0, Double(z))
    let invN = 1.0 / n
    let tileMinX = Double(x) * invN
    let tileMaxX = Double(x + 1) * invN
    let tileMinY = Double(y) * invN
    let tileMaxY = Double(y + 1) * invN

    let worldPx = Double(kTileSize) * n
    let uncInner: Float = z >= 15 ? 1.05 : (z >= 13 ? 0.85 : (z >= 11 ? 0.65 : 0.45))
    let uncOuter: Float = uncInner + 0.85
    let covInner: Float = z >= 15 ? 1.65 : (z >= 13 ? 1.35 : (z >= 11 ? 1.05 : 0.80))
    let covOuter: Float = covInner + 0.90

    let marginNorm = (Double(covOuter) + 2.0) / worldPx
    let hitMinX = tileMinX - marginNorm
    let hitMaxX = tileMaxX + marginNorm
    let hitMinY = tileMinY - marginNorm
    let hitMaxY = tileMaxY + marginNorm

    let scalePx = Double(kTileSize) * n
    let originPxX = Double(x * kTileSize)
    let originPxY = Double(y * kTileSize)

    func collectClippedSegments(_ polys: [MercatorPolyline]) -> [(Float, Float, Float, Float)] {
      var seen = Set<UInt64>()
      var segs = [(Float, Float, Float, Float)]()
      for poly in polys {
        if poly.maxX < hitMinX || poly.minX > hitMaxX || poly.maxY < hitMinY || poly.minY > hitMaxY {
          continue
        }
        let count = poly.xs.count
        guard count >= 2 else { continue }
        for i in 1..<count {
          let x0 = poly.xs[i - 1]
          let y0 = poly.ys[i - 1]
          let x1 = poly.xs[i]
          let y1 = poly.ys[i]
          if max(x0, x1) < hitMinX || min(x0, x1) > hitMaxX || max(y0, y1) < hitMinY || min(y0, y1) > hitMaxY {
            continue
          }
          let px0 = Float(x0 * scalePx - originPxX)
          let py0 = Float(y0 * scalePx - originPxY)
          let px1 = Float(x1 * scalePx - originPxX)
          let py1 = Float(y1 * scalePx - originPxY)

          let qx0 = UInt64(max(0, min(511, Int(px0 + 128))))
          let qy0 = UInt64(max(0, min(511, Int(py0 + 128))))
          let qx1 = UInt64(max(0, min(511, Int(px1 + 128))))
          let qy1 = UInt64(max(0, min(511, Int(py1 + 128))))
          let pA = (qx0 << 9) | qy0
          let pB = (qx1 << 9) | qy1
          let key = pA <= pB ? ((pA << 18) | pB) : ((pB << 18) | pA)
          if seen.insert(key).inserted {
            segs.append((px0, py0, px1, py1))
          }
        }
      }
      return segs
    }

    let uncSegs = collectClippedSegments(uncovered)
    let covSegs = collectClippedSegments(covered)
    if uncSegs.isEmpty && covSegs.isEmpty {
      return (transparentTilePNG, true)
    }

    var uncMask = [UInt8](repeating: 0, count: kTilePixels)
    if !uncSegs.isEmpty {
      uncMask.withUnsafeMutableBufferPointer { buf in
        let ptr = buf.baseAddress!
        for (x0, y0, x1, y1) in uncSegs {
          rasterizeCapsule(mask: ptr, x0: x0, y0: y0, x1: x1, y1: y1, rInner: uncInner, rOuter: uncOuter)
        }
      }
    }

    var covMask = [UInt8](repeating: 0, count: kTilePixels)
    if !covSegs.isEmpty {
      covMask.withUnsafeMutableBufferPointer { buf in
        let ptr = buf.baseAddress!
        for (x0, y0, x1, y1) in covSegs {
          rasterizeCapsule(mask: ptr, x0: x0, y0: y0, x1: x1, y1: y1, rInner: covInner, rOuter: covOuter)
        }
      }
    }

    // Composite covered green (#16a34a, alpha 0.95) over uncovered slate (#94a3b8, alpha 0.80)
    var outRGBA = [UInt8](repeating: 0, count: kTilePixels * 4)
    outRGBA.withUnsafeMutableBufferPointer { outBuf in
      let outPtr = outBuf.baseAddress!
      uncMask.withUnsafeBufferPointer { uBuf in
        let uPtr = uBuf.baseAddress!
        covMask.withUnsafeBufferPointer { cBuf in
          let cPtr = cBuf.baseAddress!
          for i in 0..<kTilePixels {
            let ca = (Int(cPtr[i]) * 242) >> 8
            let ua = (Int(uPtr[i]) * 204) >> 8
            if ca == 0 && ua == 0 { continue }
            let idx = i * 4
            if ca >= 240 || ua == 0 {
              if ca > 0 {
                outPtr[idx + 0] = 22
                outPtr[idx + 1] = 163
                outPtr[idx + 2] = 74
                outPtr[idx + 3] = UInt8(ca)
              } else {
                outPtr[idx + 0] = 148
                outPtr[idx + 1] = 163
                outPtr[idx + 2] = 184
                outPtr[idx + 3] = UInt8(ua)
              }
            } else {
              // Standard Porter-Duff src-over (green over slate)
              let invCa = 255 - ca
              let outA = ca + ((ua * invCa) >> 8)
              if outA > 0 {
                let uaScaled = (ua * invCa) >> 8
                outPtr[idx + 0] = UInt8((22 * ca + 148 * uaScaled) / outA)
                outPtr[idx + 1] = UInt8((163 * ca + 163 * uaScaled) / outA)
                outPtr[idx + 2] = UInt8((74 * ca + 184 * uaScaled) / outA)
                outPtr[idx + 3] = UInt8(min(255, outA))
              }
            }
          }
        }
      }
    }

    let pngData = outRGBA.withUnsafeBufferPointer { ptr in
      encodeFastPNGStraightRGBA(rgba: ptr.baseAddress!, width: kTileSize, height: kTileSize)
    }

    cityTileCache.setObject(pngData as NSData, forKey: cacheKey)
    return (pngData, true)
  }
}

public class RotasFogTilesModule: Module {
  private let engine = FogTileEngine()

  public func definition() -> ModuleDefinition {
    Name("RotasFogTiles")

    Events("onTileServerRestarted")

    OnCreate {
      self.engine.onServerRestarted = { [weak self] port, restarts in
        self?.sendEvent("onTileServerRestarted", [
          "port": Int(port),
          "restarts": restarts,
        ])
      }
    }

    OnDestroy {
      self.engine.onServerRestarted = nil
      self.engine.stop()
    }

    AsyncFunction("ensureServerHealthy") { () -> [String: Any] in
      return self.engine.ensureServerHealthy()
    }

    AsyncFunction("getTileUrlTemplate") { () -> String in
      return self.engine.currentUrlTemplate()
    }

    AsyncFunction("getTrackTileUrlTemplate") { () -> String in
      return self.engine.currentTrackUrlTemplate()
    }

    AsyncFunction("getCityStreetsTileUrlTemplate") { () -> String in
      return self.engine.currentCityStreetsUrlTemplate()
    }

    AsyncFunction("setTrackStyle") { (hexColor: String, opacity: Double) -> String in
      return self.engine.setTrackStyle(hexColor: hexColor, opacity: opacity)
    }

    AsyncFunction("setActivities") { (tracks: [[[Double]]]) -> String in
      return self.engine.setActivities(tracks)
    }

    AsyncFunction("setLiveState") { (liveTrail: [[Double]], livePosition: [Double]?, completedBlocks: [[[Double]]]) -> String in
      return self.engine.setLiveState(
        liveTrail: liveTrail,
        livePosition: livePosition,
        completedBlocks: completedBlocks
      )
    }

    AsyncFunction("setClearCompletedBlocks") { (enabled: Bool) -> String in
      return self.engine.setClearCompletedBlocks(enabled)
    }

    AsyncFunction("setCompletedBlocks") { (blocks: [[[Double]]]) -> String in
      return self.engine.setHistoricalCompletedBlocks(blocks)
    }

    AsyncFunction("setCityStreets") { (covered: [[[Double]]], uncovered: [[[Double]]]) -> String in
      return self.engine.setCityStreets(covered: covered, uncovered: uncovered)
    }

    AsyncFunction("clearCityStreets") { () -> Void in
      self.engine.clearCityStreets()
    }

    AsyncFunction("getDebugStats") { () -> [String: Any] in
      return self.engine.getDebugStats()
    }

    AsyncFunction("searchPlaces") { (query: String, biasLat: Double, biasLng: Double, promise: Promise) in
      let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
      guard trimmed.count >= 2 else {
        promise.resolve([[String: Any]]())
        return
      }
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = trimmed
      let center = CLLocationCoordinate2D(latitude: biasLat, longitude: biasLng)
      request.region = MKCoordinateRegion(
        center: center,
        latitudinalMeters: 35_000,
        longitudinalMeters: 35_000
      )
      let search = MKLocalSearch(request: request)
      search.start { response, error in
        if error != nil {
          promise.resolve([[String: Any]]())
          return
        }
        let items = response?.mapItems ?? []
        var results = [[String: Any]]()
        results.reserveCapacity(min(items.count, 8))
        for item in items.prefix(8) {
          let pm = item.placemark
          let coord = pm.coordinate
          let streetParts = [pm.thoroughfare, pm.subThoroughfare].compactMap { $0 }.filter { !$0.isEmpty }
          let streetLabel = streetParts.joined(separator: ", ")
          let title = !streetLabel.isEmpty ? streetLabel : (item.name ?? pm.name ?? trimmed)
          let subParts = [pm.postalCode, pm.locality, pm.administrativeArea, pm.country]
            .compactMap { $0 }
            .filter { !$0.isEmpty && $0 != title }
          results.append([
            "label": title,
            "subtitle": subParts.joined(separator: ", "),
            "lat": coord.latitude,
            "lng": coord.longitude,
          ])
        }
        promise.resolve(results)
      }
    }

    AsyncFunction("canShareToInstagramStories") { (promise: Promise) in
      DispatchQueue.main.async {
        guard let url = URL(string: "instagram-stories://share") else {
          promise.resolve(false)
          return
        }
        promise.resolve(UIApplication.shared.canOpenURL(url))
      }
    }

    AsyncFunction("shareToInstagramStories") { (fileUri: String, asSticker: Bool, promise: Promise) in
      let fileURL: URL
      if fileUri.hasPrefix("file://"), let parsed = URL(string: fileUri) {
        fileURL = parsed
      } else {
        fileURL = URL(fileURLWithPath: fileUri)
      }
      guard let pngData = try? Data(contentsOf: fileURL), !pngData.isEmpty else {
        promise.resolve(false)
        return
      }
      DispatchQueue.main.async {
        let sourceApp = Bundle.main.bundleIdentifier ?? "com.icaromh.rotas"
        guard let shareURL = URL(string: "instagram-stories://share?source_application=\(sourceApp)"),
              UIApplication.shared.canOpenURL(shareURL)
        else {
          promise.resolve(false)
          return
        }
        let pasteboardKey = asSticker
          ? "com.instagram.sharedSticker.stickerImage"
          : "com.instagram.sharedSticker.backgroundImage"
        let pasteboardItems: [[String: Any]] = [[pasteboardKey: pngData]]
        let pasteboardOptions: [UIPasteboard.OptionsKey: Any] = [
          .expirationDate: Date().addingTimeInterval(300)
        ]
        UIPasteboard.general.setItems(pasteboardItems, options: pasteboardOptions)
        UIApplication.shared.open(shareURL, options: [:]) { success in
          promise.resolve(success)
        }
      }
    }

    AsyncFunction("saveImageToPhotos") { (fileUri: String, promise: Promise) in
      let fileURL: URL
      if fileUri.hasPrefix("file://"), let parsed = URL(string: fileUri) {
        fileURL = parsed
      } else {
        fileURL = URL(fileURLWithPath: fileUri)
      }
      guard FileManager.default.fileExists(atPath: fileURL.path) else {
        promise.resolve("error")
        return
      }
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited else {
          promise.resolve("denied")
          return
        }
        PHPhotoLibrary.shared().performChanges({
          let request = PHAssetCreationRequest.forAsset()
          request.addResource(with: .photo, fileURL: fileURL, options: nil)
        }) { success, _ in
          promise.resolve(success ? "saved" : "error")
        }
      }
    }

    AsyncFunction("copyImageToClipboard") { (fileUri: String, promise: Promise) in
      let fileURL: URL
      if fileUri.hasPrefix("file://"), let parsed = URL(string: fileUri) {
        fileURL = parsed
      } else {
        fileURL = URL(fileURLWithPath: fileUri)
      }
      guard let pngData = try? Data(contentsOf: fileURL), !pngData.isEmpty else {
        promise.resolve(false)
        return
      }
      DispatchQueue.main.async {
        UIPasteboard.general.setData(pngData, forPasteboardType: "public.png")
        promise.resolve(true)
      }
    }
  }
}
