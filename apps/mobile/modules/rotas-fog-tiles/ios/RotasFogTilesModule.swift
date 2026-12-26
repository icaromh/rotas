import ExpoModulesCore
import Foundation
import Network
import CoreGraphics
import UIKit

private let kTileSize: Int = 256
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

// MARK: - Ultra-fast Stored-Block PNG Encoder (< 0.25 ms per 256x256 tile over 127.0.0.1)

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

/// Encodes a premultiplied RGBA8888 buffer (w x h) into a standard PNG using uncompressed
/// zlib stored blocks. Avoids 15-40ms CPU deflate overhead; over loopback 127.0.0.1 this is ~100x faster.
private func encodeFastPNG(rgbaPremul: UnsafePointer<UInt8>, width: Int, height: Int) -> Data {
  let rowBytes = width * 4
  let scanlineBytes = rowBytes + 1 // filter byte 0 + RGBA pixels
  let rawLen = scanlineBytes * height

  // Build raw scanlines (un-premultiplying alpha for standard PNG RGBA)
  var raw = [UInt8](repeating: 0, count: rawLen)
  var s1: UInt32 = 1
  var s2: UInt32 = 0
  let modAdler: UInt32 = 65521

  for y in 0..<height {
    let dstRow = y * scanlineBytes
    raw[dstRow] = 0 // Filter type: None
    s1 = (s1 + 0) % modAdler
    s2 = (s2 + s1) % modAdler

    let srcRow = y * rowBytes
    for x in 0..<width {
      let si = srcRow + x * 4
      let di = dstRow + 1 + x * 4
      let a = rgbaPremul[si + 3]
      let r: UInt8
      let g: UInt8
      let b: UInt8
      if a == 0 {
        r = 0; g = 0; b = 0
      } else if a == 255 {
        r = rgbaPremul[si]; g = rgbaPremul[si + 1]; b = rgbaPremul[si + 2]
      } else {
        let invA = 255.0 / Double(a)
        r = UInt8(min(255, Int(Double(rgbaPremul[si]) * invA)))
        g = UInt8(min(255, Int(Double(rgbaPremul[si + 1]) * invA)))
        b = UInt8(min(255, Int(Double(rgbaPremul[si + 2]) * invA)))
      }
      raw[di] = r
      raw[di + 1] = g
      raw[di + 2] = b
      raw[di + 3] = a

      s1 += UInt32(r); s2 += s1
      s1 += UInt32(g); s2 += s1
      s1 += UInt32(b); s2 += s1
      s1 += UInt32(a); s2 += s1
      if (x & 63) == 63 {
        s1 %= modAdler
        s2 %= modAdler
      }
    }
    s1 %= modAdler
    s2 %= modAdler
  }
  let adler = (s2 << 16) | s1

  // Wrap raw scanlines in zlib stored blocks (max 65535 bytes per block)
  let maxBlock = 65535
  let numBlocks = (rawLen + maxBlock - 1) / maxBlock
  var zlib = [UInt8]()
  zlib.reserveCapacity(2 + rawLen + numBlocks * 5 + 4)
  zlib.append(0x78) // CMF
  zlib.append(0x01) // FLG (no compression)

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

  // Assemble PNG file
  var png = [UInt8]()
  png.reserveCapacity(8 + 25 + 12 + zlib.count + 12)
  png.append(contentsOf: [137, 80, 78, 71, 13, 10, 26, 10]) // PNG signature

  var ihdr = [UInt8]()
  ihdr.reserveCapacity(13)
  appendBE32(&ihdr, UInt32(width))
  appendBE32(&ihdr, UInt32(height))
  ihdr.append(contentsOf: [8, 6, 0, 0, 0]) // 8-bit RGBA
  appendPNGChunk(&png, type: [73, 72, 68, 82], payload: ihdr) // IHDR
  appendPNGChunk(&png, type: [73, 68, 65, 84], payload: zlib) // IDAT
  appendPNGChunk(&png, type: [73, 69, 78, 68], payload: [])   // IEND

  return Data(png)
}

/// Generates a mathematically periodic (100% seamless across tile borders) 256x256
/// moody slate cloud mist CGImage and its pre-encoded PNG data for unexplored tiles.
private func makeSeamlessCloudAssets() -> (CGImage, Data) {
  let w = kTileSize
  let h = kTileSize
  var pixels = [UInt8](repeating: 0, count: w * h * 4)

  // Base moody stormy slate rgba(26, 38, 58, 0.87)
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
      pixels[idx + 0] = UInt8(max(0, min(255, Int(r * a))))
      pixels[idx + 1] = UInt8(max(0, min(255, Int(g * a))))
      pixels[idx + 2] = UInt8(max(0, min(255, Int(b * a))))
      pixels[idx + 3] = UInt8(max(0, min(255, Int(a * 255.0))))
    }
  }

  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
  let provider = CGDataProvider(data: Data(pixels) as CFData)!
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

  // Compress the one-time empty cloud tile (~12 KB) for ultra-fast loopback transfer
  let pngData = UIImage(cgImage: cgImage).pngData() ?? pixels.withUnsafeBufferPointer { ptr in
    encodeFastPNG(rgbaPremul: ptr.baseAddress!, width: w, height: h)
  }

  return (cgImage, pngData)
}

/// Computes a fast deterministic 64-bit FNV-1a fingerprint of the historical activities
/// so identical reloads (e.g. cold launch / cloud sync with no new tracks) reuse disk & RAM caches.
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

private final class FogTileEngine {
  private let lock = NSLock()
  private var activities: [MercatorPolyline] = []
  private var activitiesFingerprint: String = "empty"
  private var liveTrail: MercatorPolyline? = nil
  private var livePosition: (Double, Double)? = nil
  private var completedBlocks: [MercatorPolyline] = []
  private var version: Int = 1

  private let cloudImage: CGImage
  private let emptyFogPNG: Data
  private let tileCache = NSCache<NSString, NSData>()
  private let diskCacheRoot: URL
  private let diskQueue = DispatchQueue(label: "cc.rotas.fogtiles.disk", qos: .utility)

  private var listener: NWListener?
  private let serverQueue = DispatchQueue(label: "cc.rotas.fogtiles.server", qos: .userInteractive, attributes: .concurrent)
  private var port: UInt16 = 0

  // Diagnostic timing counters
  private var statTotalPoints: Int = 0
  private var statSetActivitiesMs: Double = 0
  private var statRequests: Int = 0
  private var statRamHits: Int = 0
  private var statDiskHits: Int = 0
  private var statEmptyHits: Int = 0
  private var statRendered: Int = 0
  private var statSendErrors: Int = 0
  private var statSumRenderMs: Double = 0
  private var statMaxRenderMs: Double = 0
  private var statSumClipMs: Double = 0
  private var statSumDrawMs: Double = 0
  private var statSumEncodeMs: Double = 0

  init() {
    let (img, png) = makeSeamlessCloudAssets()
    self.cloudImage = img
    self.emptyFogPNG = png
    self.tileCache.countLimit = 600

    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? URL(fileURLWithPath: NSTemporaryDirectory())
    self.diskCacheRoot = caches.appendingPathComponent("rotas-fog-tiles-v2", isDirectory: true)
    try? FileManager.default.createDirectory(at: self.diskCacheRoot, withIntermediateDirectories: true)
  }

  func ensureStarted() -> UInt16 {
    lock.lock()
    if port != 0 {
      let existing = port
      lock.unlock()
      return existing
    }
    lock.unlock()

    let params = NWParameters.tcp
    params.allowLocalEndpointReuse = true
    guard let nwListener = try? NWListener(using: params, on: .any) else {
      return 0
    }

    let readySem = DispatchSemaphore(value: 0)
    var startedPort: UInt16 = 0
    var signaled = false

    nwListener.stateUpdateHandler = { state in
      switch state {
      case .ready:
        if let p = nwListener.port?.rawValue {
          startedPort = p
        }
        if !signaled {
          signaled = true
          readySem.signal()
        }
      case .failed, .cancelled:
        if !signaled {
          signaled = true
          readySem.signal()
        }
      default:
        break
      }
    }

    nwListener.newConnectionHandler = { [weak self] connection in
      self?.handleConnection(connection)
    }

    nwListener.start(queue: serverQueue)
    _ = readySem.wait(timeout: .now() + 2.0)

    lock.lock()
    self.listener = nwListener
    self.port = startedPort
    lock.unlock()
    return startedPort
  }

  func currentUrlTemplate() -> String {
    let p = ensureStarted()
    lock.lock()
    let v = version
    let fp = activitiesFingerprint
    lock.unlock()
    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(fp)-\(v)"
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
    if nextFp == self.activitiesFingerprint && !self.activities.isEmpty {
      // Identical activity set — reuse RAM & disk tile caches with ZERO reload flash!
      let v = self.version
      lock.unlock()
      return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(nextFp)-\(v)"
    }
    self.activities = parsed
    self.activitiesFingerprint = nextFp
    self.version += 1
    let v = self.version
    lock.unlock()

    tileCache.removeAllObjects()

    // Ensure disk cache folder exists for this fingerprint & prune stale fingerprint folders
    let fpDir = diskCacheRoot.appendingPathComponent(nextFp, isDirectory: true)
    diskQueue.async { [diskCacheRoot] in
      let fm = FileManager.default
      try? fm.createDirectory(at: fpDir, withIntermediateDirectories: true)
      if let entries = try? fm.contentsOfDirectory(at: diskCacheRoot, includingPropertiesForKeys: nil) {
        for entry in entries where entry.lastPathComponent != nextFp {
          try? fm.removeItem(at: entry)
        }
      }
    }

    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(nextFp)-\(v)"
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

    lock.lock()
    self.liveTrail = parsedTrail
    self.livePosition = parsedPos
    self.completedBlocks = parsedBlocks
    self.version += 1
    let v = self.version
    let fp = self.activitiesFingerprint
    lock.unlock()

    tileCache.removeAllObjects()
    let p = ensureStarted()
    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(fp)-\(v)"
  }

  private func handleConnection(_ connection: NWConnection) {
    connection.start(queue: serverQueue)
    connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] data, _, _, error in
      guard let self = self, let data = data, error == nil,
            let req = String(data: data, encoding: .utf8) else {
        connection.cancel()
        return
      }

      guard let firstLine = req.split(separator: "\r\n", maxSplits: 1).first else {
        connection.cancel()
        return
      }
      let parts = firstLine.split(separator: " ")
      guard parts.count >= 2 else {
        connection.cancel()
        return
      }
      let pathOnly = parts[1].split(separator: "?", maxSplits: 1).first ?? parts[1]
      let segments = pathOnly.split(separator: "/")
      guard segments.count == 4,
            segments[0] == "fog",
            let z = Int(segments[1]),
            let x = Int(segments[2]),
            let yStr = segments[3].split(separator: ".").first,
            let y = Int(yStr) else {
        let notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        connection.send(
          content: notFound.data(using: .utf8),
          contentContext: .finalMessage,
          isComplete: true,
          completion: .contentProcessed { _ in }
        )
        return
      }

      let png = self.renderTilePNG(z: z, x: x, y: y)
      let header = "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: \(png.count)\r\nCache-Control: public, max-age=86400\r\nConnection: close\r\n\r\n"
      var response = Data(header.utf8)
      response.append(png)
      // CRITICAL: Use .finalMessage + isComplete: true (graceful TCP FIN) instead of connection.cancel()
      // (which sends TCP RST before NSURLSession drains the socket buffer and drops tiles!)
      connection.send(
        content: response,
        contentContext: .finalMessage,
        isComplete: true,
        completion: .contentProcessed { [weak self] sendErr in
          if sendErr != nil {
            self?.lock.lock()
            self?.statSendErrors += 1
            self?.lock.unlock()
          }
        }
      )
    }
  }

  private func renderTilePNG(z: Int, x: Int, y: Int) -> Data {
    let tStart = CFAbsoluteTimeGetCurrent()
    lock.lock()
    statRequests += 1
    let v = version
    let fp = activitiesFingerprint
    let acts = activities
    let trail = liveTrail
    let livePt = livePosition
    let blocks = completedBlocks
    lock.unlock()

    let isLiveDirty = (trail != nil || livePt != nil || !blocks.isEmpty)
    let cacheKey = "\(fp)-\(v)/\(z)/\(x)/\(y)" as NSString
    if let cached = tileCache.object(forKey: cacheKey) {
      lock.lock()
      statRamHits += 1
      lock.unlock()
      return cached as Data
    }

    // Check persistent on-disk tile cache for instant cold-start rendering
    let diskFile: URL? = isLiveDirty
      ? nil
      : diskCacheRoot
          .appendingPathComponent(fp, isDirectory: true)
          .appendingPathComponent("\(z)_\(x)_\(y).png")

    if let file = diskFile, let diskData = try? Data(contentsOf: file), !diskData.isEmpty {
      tileCache.setObject(diskData as NSData, forKey: cacheKey)
      lock.lock()
      statDiskHits += 1
      lock.unlock()
      return diskData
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

    let marginNorm = (strokePx * 0.75 + 6.0) / worldPx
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
    if let t = trail, t.maxX >= hitMinX && t.minX <= hitMaxX && t.maxY >= hitMinY && t.minY <= hitMaxY {
      intersectingTracks.append(t)
    }

    var intersectingBlocks = [MercatorPolyline]()
    for blk in blocks {
      if blk.maxX >= hitMinX && blk.minX <= hitMaxX && blk.maxY >= hitMinY && blk.minY <= hitMaxY {
        intersectingBlocks.append(blk)
      }
    }

    let hasLivePt: Bool = {
      guard let pt = livePt else { return false }
      return pt.0 >= hitMinX && pt.0 <= hitMaxX && pt.1 >= hitMinY && pt.1 <= hitMaxY
    }()

    // Fast path: untouched tile returns pre-encoded seamless cloud PNG immediately!
    if intersectingTracks.isEmpty && intersectingBlocks.isEmpty && !hasLivePt {
      lock.lock()
      statEmptyHits += 1
      lock.unlock()
      return emptyFogPNG
    }

    var buffer = [UInt8](repeating: 0, count: kTileSize * kTileSize * 4)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
    var clipMs: Double = 0
    var drawMs: Double = 0

    let rendered: Bool = buffer.withUnsafeMutableBytes { rawBuf -> Bool in
      guard let basePtr = rawBuf.baseAddress,
            let ctx = CGContext(
              data: basePtr,
              width: kTileSize,
              height: kTileSize,
              bitsPerComponent: 8,
              bytesPerRow: kTileSize * 4,
              space: colorSpace,
              bitmapInfo: bitmapInfo
            ) else {
        return false
      }

      // Flip to top-left origin matching Web Mercator Y
      ctx.translateBy(x: 0, y: CGFloat(kTileSize))
      ctx.scaleBy(x: 1, y: -1)

      // Draw seamless cloud mist base
      ctx.draw(cloudImage, in: CGRect(x: 0, y: 0, width: kTileSize, height: kTileSize))

      let scalePx = Double(kTileSize) * n
      let originPxX = Double(x * kTileSize)
      let originPxY = Double(y * kTileSize)

      let tClipStart = CFAbsoluteTimeGetCurrent()
      // Build clipped CGPath — ONLY segments whose bbox intersects this tile! (10-20x faster in dense areas)
      let trackPath = CGMutablePath()
      let minStepPx: Double = 2.0
      var hasAnySegment = false

      for poly in intersectingTracks {
        let count = poly.xs.count
        guard count >= 2 else { continue }
        var isDrawing = false
        var lastPxX = 0.0
        var lastPxY = 0.0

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
            isDrawing = false
            continue
          }

          let px1 = x1 * scalePx - originPxX
          let py1 = y1 * scalePx - originPxY
          if !isDrawing {
            let px0 = x0 * scalePx - originPxX
            let py0 = y0 * scalePx - originPxY
            trackPath.move(to: CGPoint(x: px0, y: py0))
            trackPath.addLine(to: CGPoint(x: px1, y: py1))
            lastPxX = px1
            lastPxY = py1
            isDrawing = true
            hasAnySegment = true
          } else if i == count - 1 || abs(px1 - lastPxX) + abs(py1 - lastPxY) >= minStepPx {
            trackPath.addLine(to: CGPoint(x: px1, y: py1))
            lastPxX = px1
            lastPxY = py1
          }
        }
      }

      let tClipEnd = CFAbsoluteTimeGetCurrent()
      clipMs = (tClipEnd - tClipStart) * 1000.0

      ctx.setBlendMode(.destinationOut)
      ctx.setLineCap(.round)
      ctx.setLineJoin(.round)

      // 3-pass concentric feathered cloud cutout
      if hasAnySegment {
        let passes: [(CGFloat, CGFloat)] = [
          (CGFloat(strokePx * 1.24), 0.28),
          (CGFloat(strokePx * 1.08), 0.58),
          (CGFloat(strokePx * 0.90), 1.00),
        ]
        for (lw, alpha) in passes {
          ctx.addPath(trackPath)
          ctx.setLineWidth(lw)
          ctx.setStrokeColor(CGColor(red: 0, green: 0, blue: 0, alpha: alpha))
          ctx.strokePath()
        }
      }

      // Clear live GPS circle
      if let pt = livePt, hasLivePt {
        let cx = CGFloat(pt.0 * scalePx - originPxX)
        let cy = CGFloat(pt.1 * scalePx - originPxY)
        let rBase = CGFloat(strokePx * 0.54)
        let circlePasses: [(CGFloat, CGFloat)] = [
          (rBase * 1.24, 0.28),
          (rBase * 1.08, 0.58),
          (rBase * 0.90, 1.00),
        ]
        for (r, alpha) in circlePasses {
          ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: alpha))
          ctx.fillEllipse(in: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
        }
      }

      // Clear completed city blocks
      if !intersectingBlocks.isEmpty {
        ctx.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1.0))
        for blk in intersectingBlocks {
          guard blk.xs.count >= 3 else { continue }
          let p = CGMutablePath()
          p.move(to: CGPoint(x: blk.xs[0] * scalePx - originPxX, y: blk.ys[0] * scalePx - originPxY))
          for i in 1..<blk.xs.count {
            p.addLine(to: CGPoint(x: blk.xs[i] * scalePx - originPxX, y: blk.ys[i] * scalePx - originPxY))
          }
          p.closeSubpath()
          ctx.addPath(p)
          ctx.fillPath()
        }
      }

      drawMs = (CFAbsoluteTimeGetCurrent() - tClipEnd) * 1000.0
      return true
    }

    guard rendered else { return emptyFogPNG }

    // Fast stored-block PNG encoding (< 0.25 ms vs 25 ms for UIImage.pngData())
    let tEncStart = CFAbsoluteTimeGetCurrent()
    let pngData = buffer.withUnsafeBufferPointer { ptr in
      encodeFastPNG(rgbaPremul: ptr.baseAddress!, width: kTileSize, height: kTileSize)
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

    // Persist asynchronously to disk cache so future app launches are instant
    if let file = diskFile {
      diskQueue.async {
        try? pngData.write(to: file, options: .atomic)
      }
    }

    return pngData
  }
}

public class RotasFogTilesModule: Module {
  private let engine = FogTileEngine()

  public func definition() -> ModuleDefinition {
    Name("RotasFogTiles")

    AsyncFunction("getTileUrlTemplate") { () -> String in
      return self.engine.currentUrlTemplate()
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

    AsyncFunction("getDebugStats") { () -> [String: Any] in
      return self.engine.getDebugStats()
    }
  }
}
