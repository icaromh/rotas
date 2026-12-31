Pod::Spec.new do |s|
  s.name           = 'RotasFogTiles'
  s.version        = '1.0.0'
  s.summary        = 'Native iOS local Fog of War tile renderer for MapLibre RasterSource'
  s.description    = 'Renders 256x256 seamless cloud Fog of War PNG tiles locally in Swift/CoreGraphics over a loopback NWListener for 120fps MapLibre rendering.'
  s.author         = 'Rotas'
  s.homepage       = 'https://www.rotas.cc'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
  s.frameworks = 'Network', 'CoreGraphics', 'UIKit', 'ImageIO', 'Photos'
end
