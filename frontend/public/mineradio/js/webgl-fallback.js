(function () {
  'use strict';

  // MineRadio's desktop runtime initializes its search, audio and room bridge
  // code after constructing the Three.js renderer. If WebGL is unavailable
  // (for example in headless browsers or stripped-down environments) that
  // constructor throws and aborts the whole runtime before the player can
  // announce itself. Keep the runtime usable by swapping in a no-op renderer;
  // browsers with WebGL still receive the original renderer untouched.
  if (!window.THREE || typeof window.THREE.WebGLRenderer !== 'function') return;

  var NativeWebGLRenderer = window.THREE.WebGLRenderer;
  var webglSupport = null;

  function webglAvailable() {
    if (webglSupport !== null) return webglSupport;
    try {
      var probe = document.createElement('canvas');
      var context = probe.getContext('webgl2')
        || probe.getContext('webgl')
        || probe.getContext('experimental-webgl');
      if (context && context.getExtension) {
        var loseContext = context.getExtension('WEBGL_lose_context');
        if (loseContext) loseContext.loseContext();
      }
      webglSupport = Boolean(context);
    } catch (error) {
      webglSupport = false;
    }
    return webglSupport;
  }

  function createFallbackRenderer() {
    var canvas = document.createElement('canvas');
    var pixelRatio = 1;
    var animationCallback = null;
    var animationFrame = 0;

    function animationTick(time) {
      animationFrame = 0;
      if (typeof animationCallback !== 'function') return;
      animationCallback(time);
      if (typeof animationCallback === 'function') {
        animationFrame = window.requestAnimationFrame(animationTick);
      }
    }

    return {
      domElement: canvas,
      isFallbackRenderer: true,
      capabilities: {
        isWebGL2: false,
        maxTextureSize: 4096,
        maxTextureImageUnits: 16,
        maxVertexTextures: 0,
        maxTextures: 16,
        maxAttributes: 16,
        maxVaryings: 8,
        maxVertexUniforms: 1024,
        maxFragmentUniforms: 1024,
        precision: 'highp',
        logarithmicDepthBuffer: false,
        getMaxAnisotropy: function () { return 1; },
      },
      info: {
        memory: { geometries: 0, textures: 0 },
        render: { calls: 0, triangles: 0, points: 0, lines: 0, frame: 0 },
        programs: [],
      },
      renderLists: { dispose: function () {} },
      setClearColor: function () {},
      setPixelRatio: function (value) {
        var next = Number(value);
        if (Number.isFinite(next) && next > 0) pixelRatio = next;
      },
      getPixelRatio: function () { return pixelRatio; },
      setSize: function (width, height) {
        var nextWidth = Math.max(1, Math.floor(Number(width) || 1));
        var nextHeight = Math.max(1, Math.floor(Number(height) || 1));
        canvas.width = Math.max(1, Math.round(nextWidth * pixelRatio));
        canvas.height = Math.max(1, Math.round(nextHeight * pixelRatio));
      },
      setAnimationLoop: function (callback) {
        animationCallback = typeof callback === 'function' ? callback : null;
        if (typeof animationCallback === 'function' && !animationFrame) {
          animationFrame = window.requestAnimationFrame(animationTick);
        }
      },
      render: function () {},
      compile: function () {},
      initTexture: function () {},
      getContext: function () { return null; },
      forceContextLoss: function () {},
      dispose: function () {},
    };
  }

  function SafeWebGLRenderer(parameters) {
    if (!webglAvailable()) {
      window.__MINERADIO_WEBGL_UNAVAILABLE__ = true;
      console.warn('[Mineradio] WebGL is unavailable; using the simplified renderer.');
      return createFallbackRenderer();
    }
    try {
      return new NativeWebGLRenderer(parameters);
    } catch (error) {
      window.__MINERADIO_WEBGL_UNAVAILABLE__ = true;
      console.warn('[Mineradio] WebGL is unavailable; using the simplified renderer.', error);
      return createFallbackRenderer();
    }
  }

  SafeWebGLRenderer.prototype = NativeWebGLRenderer.prototype;
  window.THREE.WebGLRenderer = SafeWebGLRenderer;
})();
