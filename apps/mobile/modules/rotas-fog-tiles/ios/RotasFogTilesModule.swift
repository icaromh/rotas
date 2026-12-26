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

      // Multi-octave periodic cloud harmonics (guaranteed seamless at u=0..1, v=0..1)
      let n1 =
        0.45 * sin(twoPi * (u * 1.0 + v * 1.0) + 0.4)
        + 0.35 * cos(twoPi * (u * 2.0 - v * 1.0) + 1.1)
        + 0.25 * sin(twoPi * (u * 1.0 - v * 2.0) + 2.3)
      let n2 =
        0.50 * cos(twoPi * (u * 3.0 + v * 2.0) + 0.7)
        + 0.30 * sin(twoPi * (u * 2.0 + v * 4.0) + 1.9)
        + 0.20 * cos(twoPi * (u * 4.0 - v * 3.0) + 0.2)

      // Map to [0, 1] cloud billow & shadow factors
      let billow = max(0.0, min(1.0, (n1 * 0.55 + n2 * 0.30) * 0.5 + 0.5))
      let trough = max(0.0, min(1.0, (-n1 * 0.45 + n2 * 0.35) * 0.5 + 0.5))

      // Subtle cool-slate highlights + deeper volumetric shadow troughs
      let billowAlpha = max(0.0, (billow - 0.35) * 0.38)
      let shadowAlpha = max(0.0, (trough - 0.42) * 0.30)

      var r = baseR * (1.0 - billowAlpha) + 158.0 * billowAlpha
      var g = baseG * (1.0 - billowAlpha) + 184.0 * billowAlpha
      var b = baseB * (1.0 - billowAlpha) + 219.0 * billowAlpha

      r = r * (1.0 - shadowAlpha) + 16.0 * shadowAlpha
      g = g * (1.0 - shadowAlpha) + 24.0 * shadowAlpha
      b = b * (1.0 - shadowAlpha) + 42.0 * shadowAlpha

      let a = max(0.76, min(0.92, baseA + billowAlpha * 0.08 - shadowAlpha * 0.04))

      // Premultiplied RGBA for CoreGraphics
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

  let pngData = UIImage(cgImage: cgImage).pngData() ?? Data()
  return (cgImage, pngData)
}

private final class FogTileEngine {
  private let lock = NSLock()
  private var activities: [MercatorPolyline] = []
  private var liveTrail: MercatorPolyline? = nil
  private var livePosition: (Double, Double)? = nil
  private var completedBlocks: [MercatorPolyline] = []
  private var version: Int = 1

  private let cloudImage: CGImage
  private let emptyFogPNG: Data
  private let tileCache = NSCache<NSString, NSData>()

  private var listener: NWListener?
  private let serverQueue = DispatchQueue(label: "cc.rotas.fogtiles.server", qos: .userInitiated, attributes: .concurrent)
  private var port: UInt16 = 0

  init() {
    let (img, png) = makeSeamlessCloudAssets()
    self.cloudImage = img
    self.emptyFogPNG = png
    self.tileCache.countLimit = 300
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

    nwListener.stateUpdateHandler = { state in
      switch state {
      case .ready:
        if let p = nwListener.port?.rawValue {
          startedPort = p
        }
        readySem.signal()
      case .failed, .cancelled:
        readySem.signal()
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
    lock.unlock()
    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(v)"
  }

  func setActivities(_ rawTracks: [[[Double]]]) -> String {
    var parsed = [MercatorPolyline]()
    parsed.reserveCapacity(rawTracks.count)
    for track in rawTracks {
      if let poly = buildMercatorPolyline(from: track) {
        parsed.append(poly)
      }
    }

    lock.lock()
    self.activities = parsed
    self.version += 1
    let v = self.version
    lock.unlock()

    tileCache.removeAllObjects()
    let p = ensureStarted()
    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(v)"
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
    lock.unlock()

    tileCache.removeAllObjects()
    let p = ensureStarted()
    return "http://127.0.0.1:\(p)/fog/{z}/{x}/{y}.png?v=\(v)"
  }

  private func handleConnection(_ connection: NWConnection) {
    connection.start(queue: serverQueue)
    connection.receive(minimumIncompleteLength: 1, maximumLength: 2048) { [weak self] data, _, _, error in
      guard let self = self, let data = data, error == nil,
            let req = String(data: data, encoding: .utf8) else {
        connection.cancel()
        return
      }

      // Parse "GET /fog/{z}/{x}/{y}.png?v=..."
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
        connection.send(content: notFound.data(using: .utf8), completion: .contentProcessed { _ in
          connection.cancel()
        })
        return
      }

      let png = self.renderTilePNG(z: z, x: x, y: y)
      let header = "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: \(png.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
      var response = Data(header.utf8)
      response.append(png)
      connection.send(content: response, completion: .contentProcessed { _ in
        connection.cancel()
      })
    }
  }

  private func renderTilePNG(z: Int, x: Int, y: Int) -> Data {
    lock.lock()
    let v = version
    let acts = activities
    let trail = liveTrail
    let livePt = livePosition
    let blocks = completedBlocks
    lock.unlock()

    let cacheKey = "\(v)/\(z)/\(x)/\(y)" as NSString
    if let cached = tileCache.object(forKey: cacheKey) {
      return cached as Data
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

    // Generous margin so wide strokes / feathering near tile boundaries never clip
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
      return emptyFogPNG
    }

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue
    guard let ctx = CGContext(
      data: nil,
      width: kTileSize,
      height: kTileSize,
      bitsPerComponent: 8,
      bytesPerRow: kTileSize * 4,
      space: colorSpace,
      bitmapInfo: bitmapInfo
    ) else {
      return emptyFogPNG
    }

    // Flip to top-left origin matching Web Mercator Y
    ctx.translateBy(x: 0, y: CGFloat(kTileSize))
    ctx.scaleBy(x: 1, y: -1)

    // Draw seamless cloud mist base
    ctx.draw(cloudImage, in: CGRect(x: 0, y: 0, width: kTileSize, height: kTileSize))

    let scalePx = Double(kTileSize) * n
    let originPxX = Double(x * kTileSize)
    let originPxY = Double(y * kTileSize)

    // Build combined CGPath for all intersecting tracks
    let trackPath = CGMutablePath()
    let minStepPx: Double = 1.5
    for poly in intersectingTracks {
      let count = poly.xs.count
      guard count >= 2 else { continue }
      var lastPxX = poly.xs[0] * scalePx - originPxX
      var lastPxY = poly.ys[0] * scalePx - originPxY
      trackPath.move(to: CGPoint(x: lastPxX, y: lastPxY))
      for i in 1..<count {
        let px = poly.xs[i] * scalePx - originPxX
        let py = poly.ys[i] * scalePx - originPxY
        if i == count - 1 || abs(px - lastPxX) + abs(py - lastPxY) >= minStepPx {
          trackPath.addLine(to: CGPoint(x: px, y: py))
          lastPxX = px
          lastPxY = py
        }
      }
    }

    ctx.setBlendMode(.destinationOut)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)

    // 3-pass concentric feathered cloud cutout (<0.8ms, smooth gradient edge, zero seam clipping)
    if !intersectingTracks.isEmpty {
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

    guard let outImage = ctx.makeImage(), let pngData = UIImage(cgImage: outImage).pngData() else {
      return emptyFogPNG
    }

    tileCache.setObject(pngData as NSData, forKey: cacheKey)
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
  }
}
