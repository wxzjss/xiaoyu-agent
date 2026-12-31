(() => {
  var __create = Object.create;
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __getProtoOf = Object.getPrototypeOf;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
    // If the importer is in node compatibility mode or this is not an ESM
    // file that has been converted to a CommonJS file using a Babel-
    // compatible transform (i.e. "__esModule" has not been set), then set
    // "default" to the CommonJS "module.exports" for node compatibility.
    isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
    mod
  ));

  // node_modules/react/cjs/react.production.min.js
  var require_react_production_min = __commonJS({
    "node_modules/react/cjs/react.production.min.js"(exports) {
      "use strict";
      var l = /* @__PURE__ */ Symbol.for("react.element");
      var n = /* @__PURE__ */ Symbol.for("react.portal");
      var p = /* @__PURE__ */ Symbol.for("react.fragment");
      var q = /* @__PURE__ */ Symbol.for("react.strict_mode");
      var r = /* @__PURE__ */ Symbol.for("react.profiler");
      var t = /* @__PURE__ */ Symbol.for("react.provider");
      var u = /* @__PURE__ */ Symbol.for("react.context");
      var v = /* @__PURE__ */ Symbol.for("react.forward_ref");
      var w = /* @__PURE__ */ Symbol.for("react.suspense");
      var x = /* @__PURE__ */ Symbol.for("react.memo");
      var y = /* @__PURE__ */ Symbol.for("react.lazy");
      var z = Symbol.iterator;
      function A(a) {
        if (null === a || "object" !== typeof a) return null;
        a = z && a[z] || a["@@iterator"];
        return "function" === typeof a ? a : null;
      }
      var B = { isMounted: function() {
        return false;
      }, enqueueForceUpdate: function() {
      }, enqueueReplaceState: function() {
      }, enqueueSetState: function() {
      } };
      var C = Object.assign;
      var D = {};
      function E(a, b, e) {
        this.props = a;
        this.context = b;
        this.refs = D;
        this.updater = e || B;
      }
      E.prototype.isReactComponent = {};
      E.prototype.setState = function(a, b) {
        if ("object" !== typeof a && "function" !== typeof a && null != a) throw Error("setState(...): takes an object of state variables to update or a function which returns an object of state variables.");
        this.updater.enqueueSetState(this, a, b, "setState");
      };
      E.prototype.forceUpdate = function(a) {
        this.updater.enqueueForceUpdate(this, a, "forceUpdate");
      };
      function F() {
      }
      F.prototype = E.prototype;
      function G(a, b, e) {
        this.props = a;
        this.context = b;
        this.refs = D;
        this.updater = e || B;
      }
      var H = G.prototype = new F();
      H.constructor = G;
      C(H, E.prototype);
      H.isPureReactComponent = true;
      var I = Array.isArray;
      var J = Object.prototype.hasOwnProperty;
      var K = { current: null };
      var L = { key: true, ref: true, __self: true, __source: true };
      function M(a, b, e) {
        var d, c = {}, k = null, h = null;
        if (null != b) for (d in void 0 !== b.ref && (h = b.ref), void 0 !== b.key && (k = "" + b.key), b) J.call(b, d) && !L.hasOwnProperty(d) && (c[d] = b[d]);
        var g = arguments.length - 2;
        if (1 === g) c.children = e;
        else if (1 < g) {
          for (var f = Array(g), m = 0; m < g; m++) f[m] = arguments[m + 2];
          c.children = f;
        }
        if (a && a.defaultProps) for (d in g = a.defaultProps, g) void 0 === c[d] && (c[d] = g[d]);
        return { $$typeof: l, type: a, key: k, ref: h, props: c, _owner: K.current };
      }
      function N(a, b) {
        return { $$typeof: l, type: a.type, key: b, ref: a.ref, props: a.props, _owner: a._owner };
      }
      function O(a) {
        return "object" === typeof a && null !== a && a.$$typeof === l;
      }
      function escape(a) {
        var b = { "=": "=0", ":": "=2" };
        return "$" + a.replace(/[=:]/g, function(a2) {
          return b[a2];
        });
      }
      var P = /\/+/g;
      function Q(a, b) {
        return "object" === typeof a && null !== a && null != a.key ? escape("" + a.key) : b.toString(36);
      }
      function R(a, b, e, d, c) {
        var k = typeof a;
        if ("undefined" === k || "boolean" === k) a = null;
        var h = false;
        if (null === a) h = true;
        else switch (k) {
          case "string":
          case "number":
            h = true;
            break;
          case "object":
            switch (a.$$typeof) {
              case l:
              case n:
                h = true;
            }
        }
        if (h) return h = a, c = c(h), a = "" === d ? "." + Q(h, 0) : d, I(c) ? (e = "", null != a && (e = a.replace(P, "$&/") + "/"), R(c, b, e, "", function(a2) {
          return a2;
        })) : null != c && (O(c) && (c = N(c, e + (!c.key || h && h.key === c.key ? "" : ("" + c.key).replace(P, "$&/") + "/") + a)), b.push(c)), 1;
        h = 0;
        d = "" === d ? "." : d + ":";
        if (I(a)) for (var g = 0; g < a.length; g++) {
          k = a[g];
          var f = d + Q(k, g);
          h += R(k, b, e, f, c);
        }
        else if (f = A(a), "function" === typeof f) for (a = f.call(a), g = 0; !(k = a.next()).done; ) k = k.value, f = d + Q(k, g++), h += R(k, b, e, f, c);
        else if ("object" === k) throw b = String(a), Error("Objects are not valid as a React child (found: " + ("[object Object]" === b ? "object with keys {" + Object.keys(a).join(", ") + "}" : b) + "). If you meant to render a collection of children, use an array instead.");
        return h;
      }
      function S(a, b, e) {
        if (null == a) return a;
        var d = [], c = 0;
        R(a, d, "", "", function(a2) {
          return b.call(e, a2, c++);
        });
        return d;
      }
      function T(a) {
        if (-1 === a._status) {
          var b = a._result;
          b = b();
          b.then(function(b2) {
            if (0 === a._status || -1 === a._status) a._status = 1, a._result = b2;
          }, function(b2) {
            if (0 === a._status || -1 === a._status) a._status = 2, a._result = b2;
          });
          -1 === a._status && (a._status = 0, a._result = b);
        }
        if (1 === a._status) return a._result.default;
        throw a._result;
      }
      var U = { current: null };
      var V = { transition: null };
      var W = { ReactCurrentDispatcher: U, ReactCurrentBatchConfig: V, ReactCurrentOwner: K };
      function X() {
        throw Error("act(...) is not supported in production builds of React.");
      }
      exports.Children = { map: S, forEach: function(a, b, e) {
        S(a, function() {
          b.apply(this, arguments);
        }, e);
      }, count: function(a) {
        var b = 0;
        S(a, function() {
          b++;
        });
        return b;
      }, toArray: function(a) {
        return S(a, function(a2) {
          return a2;
        }) || [];
      }, only: function(a) {
        if (!O(a)) throw Error("React.Children.only expected to receive a single React element child.");
        return a;
      } };
      exports.Component = E;
      exports.Fragment = p;
      exports.Profiler = r;
      exports.PureComponent = G;
      exports.StrictMode = q;
      exports.Suspense = w;
      exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED = W;
      exports.act = X;
      exports.cloneElement = function(a, b, e) {
        if (null === a || void 0 === a) throw Error("React.cloneElement(...): The argument must be a React element, but you passed " + a + ".");
        var d = C({}, a.props), c = a.key, k = a.ref, h = a._owner;
        if (null != b) {
          void 0 !== b.ref && (k = b.ref, h = K.current);
          void 0 !== b.key && (c = "" + b.key);
          if (a.type && a.type.defaultProps) var g = a.type.defaultProps;
          for (f in b) J.call(b, f) && !L.hasOwnProperty(f) && (d[f] = void 0 === b[f] && void 0 !== g ? g[f] : b[f]);
        }
        var f = arguments.length - 2;
        if (1 === f) d.children = e;
        else if (1 < f) {
          g = Array(f);
          for (var m = 0; m < f; m++) g[m] = arguments[m + 2];
          d.children = g;
        }
        return { $$typeof: l, type: a.type, key: c, ref: k, props: d, _owner: h };
      };
      exports.createContext = function(a) {
        a = { $$typeof: u, _currentValue: a, _currentValue2: a, _threadCount: 0, Provider: null, Consumer: null, _defaultValue: null, _globalName: null };
        a.Provider = { $$typeof: t, _context: a };
        return a.Consumer = a;
      };
      exports.createElement = M;
      exports.createFactory = function(a) {
        var b = M.bind(null, a);
        b.type = a;
        return b;
      };
      exports.createRef = function() {
        return { current: null };
      };
      exports.forwardRef = function(a) {
        return { $$typeof: v, render: a };
      };
      exports.isValidElement = O;
      exports.lazy = function(a) {
        return { $$typeof: y, _payload: { _status: -1, _result: a }, _init: T };
      };
      exports.memo = function(a, b) {
        return { $$typeof: x, type: a, compare: void 0 === b ? null : b };
      };
      exports.startTransition = function(a) {
        var b = V.transition;
        V.transition = {};
        try {
          a();
        } finally {
          V.transition = b;
        }
      };
      exports.unstable_act = X;
      exports.useCallback = function(a, b) {
        return U.current.useCallback(a, b);
      };
      exports.useContext = function(a) {
        return U.current.useContext(a);
      };
      exports.useDebugValue = function() {
      };
      exports.useDeferredValue = function(a) {
        return U.current.useDeferredValue(a);
      };
      exports.useEffect = function(a, b) {
        return U.current.useEffect(a, b);
      };
      exports.useId = function() {
        return U.current.useId();
      };
      exports.useImperativeHandle = function(a, b, e) {
        return U.current.useImperativeHandle(a, b, e);
      };
      exports.useInsertionEffect = function(a, b) {
        return U.current.useInsertionEffect(a, b);
      };
      exports.useLayoutEffect = function(a, b) {
        return U.current.useLayoutEffect(a, b);
      };
      exports.useMemo = function(a, b) {
        return U.current.useMemo(a, b);
      };
      exports.useReducer = function(a, b, e) {
        return U.current.useReducer(a, b, e);
      };
      exports.useRef = function(a) {
        return U.current.useRef(a);
      };
      exports.useState = function(a) {
        return U.current.useState(a);
      };
      exports.useSyncExternalStore = function(a, b, e) {
        return U.current.useSyncExternalStore(a, b, e);
      };
      exports.useTransition = function() {
        return U.current.useTransition();
      };
      exports.version = "18.3.1";
    }
  });

  // node_modules/react/index.js
  var require_react = __commonJS({
    "node_modules/react/index.js"(exports, module) {
      "use strict";
      if (true) {
        module.exports = require_react_production_min();
      } else {
        module.exports = null;
      }
    }
  });

  // node_modules/scheduler/cjs/scheduler.production.min.js
  var require_scheduler_production_min = __commonJS({
    "node_modules/scheduler/cjs/scheduler.production.min.js"(exports) {
      "use strict";
      function f(a, b) {
        var c = a.length;
        a.push(b);
        a: for (; 0 < c; ) {
          var d = c - 1 >>> 1, e = a[d];
          if (0 < g(e, b)) a[d] = b, a[c] = e, c = d;
          else break a;
        }
      }
      function h(a) {
        return 0 === a.length ? null : a[0];
      }
      function k(a) {
        if (0 === a.length) return null;
        var b = a[0], c = a.pop();
        if (c !== b) {
          a[0] = c;
          a: for (var d = 0, e = a.length, w = e >>> 1; d < w; ) {
            var m = 2 * (d + 1) - 1, C = a[m], n = m + 1, x = a[n];
            if (0 > g(C, c)) n < e && 0 > g(x, C) ? (a[d] = x, a[n] = c, d = n) : (a[d] = C, a[m] = c, d = m);
            else if (n < e && 0 > g(x, c)) a[d] = x, a[n] = c, d = n;
            else break a;
          }
        }
        return b;
      }
      function g(a, b) {
        var c = a.sortIndex - b.sortIndex;
        return 0 !== c ? c : a.id - b.id;
      }
      if ("object" === typeof performance && "function" === typeof performance.now) {
        l = performance;
        exports.unstable_now = function() {
          return l.now();
        };
      } else {
        p = Date, q = p.now();
        exports.unstable_now = function() {
          return p.now() - q;
        };
      }
      var l;
      var p;
      var q;
      var r = [];
      var t = [];
      var u = 1;
      var v = null;
      var y = 3;
      var z = false;
      var A = false;
      var B = false;
      var D = "function" === typeof setTimeout ? setTimeout : null;
      var E = "function" === typeof clearTimeout ? clearTimeout : null;
      var F = "undefined" !== typeof setImmediate ? setImmediate : null;
      "undefined" !== typeof navigator && void 0 !== navigator.scheduling && void 0 !== navigator.scheduling.isInputPending && navigator.scheduling.isInputPending.bind(navigator.scheduling);
      function G(a) {
        for (var b = h(t); null !== b; ) {
          if (null === b.callback) k(t);
          else if (b.startTime <= a) k(t), b.sortIndex = b.expirationTime, f(r, b);
          else break;
          b = h(t);
        }
      }
      function H(a) {
        B = false;
        G(a);
        if (!A) if (null !== h(r)) A = true, I(J);
        else {
          var b = h(t);
          null !== b && K(H, b.startTime - a);
        }
      }
      function J(a, b) {
        A = false;
        B && (B = false, E(L), L = -1);
        z = true;
        var c = y;
        try {
          G(b);
          for (v = h(r); null !== v && (!(v.expirationTime > b) || a && !M()); ) {
            var d = v.callback;
            if ("function" === typeof d) {
              v.callback = null;
              y = v.priorityLevel;
              var e = d(v.expirationTime <= b);
              b = exports.unstable_now();
              "function" === typeof e ? v.callback = e : v === h(r) && k(r);
              G(b);
            } else k(r);
            v = h(r);
          }
          if (null !== v) var w = true;
          else {
            var m = h(t);
            null !== m && K(H, m.startTime - b);
            w = false;
          }
          return w;
        } finally {
          v = null, y = c, z = false;
        }
      }
      var N = false;
      var O = null;
      var L = -1;
      var P = 5;
      var Q = -1;
      function M() {
        return exports.unstable_now() - Q < P ? false : true;
      }
      function R() {
        if (null !== O) {
          var a = exports.unstable_now();
          Q = a;
          var b = true;
          try {
            b = O(true, a);
          } finally {
            b ? S() : (N = false, O = null);
          }
        } else N = false;
      }
      var S;
      if ("function" === typeof F) S = function() {
        F(R);
      };
      else if ("undefined" !== typeof MessageChannel) {
        T = new MessageChannel(), U = T.port2;
        T.port1.onmessage = R;
        S = function() {
          U.postMessage(null);
        };
      } else S = function() {
        D(R, 0);
      };
      var T;
      var U;
      function I(a) {
        O = a;
        N || (N = true, S());
      }
      function K(a, b) {
        L = D(function() {
          a(exports.unstable_now());
        }, b);
      }
      exports.unstable_IdlePriority = 5;
      exports.unstable_ImmediatePriority = 1;
      exports.unstable_LowPriority = 4;
      exports.unstable_NormalPriority = 3;
      exports.unstable_Profiling = null;
      exports.unstable_UserBlockingPriority = 2;
      exports.unstable_cancelCallback = function(a) {
        a.callback = null;
      };
      exports.unstable_continueExecution = function() {
        A || z || (A = true, I(J));
      };
      exports.unstable_forceFrameRate = function(a) {
        0 > a || 125 < a ? console.error("forceFrameRate takes a positive int between 0 and 125, forcing frame rates higher than 125 fps is not supported") : P = 0 < a ? Math.floor(1e3 / a) : 5;
      };
      exports.unstable_getCurrentPriorityLevel = function() {
        return y;
      };
      exports.unstable_getFirstCallbackNode = function() {
        return h(r);
      };
      exports.unstable_next = function(a) {
        switch (y) {
          case 1:
          case 2:
          case 3:
            var b = 3;
            break;
          default:
            b = y;
        }
        var c = y;
        y = b;
        try {
          return a();
        } finally {
          y = c;
        }
      };
      exports.unstable_pauseExecution = function() {
      };
      exports.unstable_requestPaint = function() {
      };
      exports.unstable_runWithPriority = function(a, b) {
        switch (a) {
          case 1:
          case 2:
          case 3:
          case 4:
          case 5:
            break;
          default:
            a = 3;
        }
        var c = y;
        y = a;
        try {
          return b();
        } finally {
          y = c;
        }
      };
      exports.unstable_scheduleCallback = function(a, b, c) {
        var d = exports.unstable_now();
        "object" === typeof c && null !== c ? (c = c.delay, c = "number" === typeof c && 0 < c ? d + c : d) : c = d;
        switch (a) {
          case 1:
            var e = -1;
            break;
          case 2:
            e = 250;
            break;
          case 5:
            e = 1073741823;
            break;
          case 4:
            e = 1e4;
            break;
          default:
            e = 5e3;
        }
        e = c + e;
        a = { id: u++, callback: b, priorityLevel: a, startTime: c, expirationTime: e, sortIndex: -1 };
        c > d ? (a.sortIndex = c, f(t, a), null === h(r) && a === h(t) && (B ? (E(L), L = -1) : B = true, K(H, c - d))) : (a.sortIndex = e, f(r, a), A || z || (A = true, I(J)));
        return a;
      };
      exports.unstable_shouldYield = M;
      exports.unstable_wrapCallback = function(a) {
        var b = y;
        return function() {
          var c = y;
          y = b;
          try {
            return a.apply(this, arguments);
          } finally {
            y = c;
          }
        };
      };
    }
  });

  // node_modules/scheduler/index.js
  var require_scheduler = __commonJS({
    "node_modules/scheduler/index.js"(exports, module) {
      "use strict";
      if (true) {
        module.exports = require_scheduler_production_min();
      } else {
        module.exports = null;
      }
    }
  });

  // node_modules/react-dom/cjs/react-dom.production.min.js
  var require_react_dom_production_min = __commonJS({
    "node_modules/react-dom/cjs/react-dom.production.min.js"(exports) {
      "use strict";
      var aa = require_react();
      var ca = require_scheduler();
      function p(a) {
        for (var b = "https://reactjs.org/docs/error-decoder.html?invariant=" + a, c = 1; c < arguments.length; c++) b += "&args[]=" + encodeURIComponent(arguments[c]);
        return "Minified React error #" + a + "; visit " + b + " for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";
      }
      var da = /* @__PURE__ */ new Set();
      var ea = {};
      function fa(a, b) {
        ha(a, b);
        ha(a + "Capture", b);
      }
      function ha(a, b) {
        ea[a] = b;
        for (a = 0; a < b.length; a++) da.add(b[a]);
      }
      var ia = !("undefined" === typeof window || "undefined" === typeof window.document || "undefined" === typeof window.document.createElement);
      var ja = Object.prototype.hasOwnProperty;
      var ka = /^[:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][:A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/;
      var la = {};
      var ma = {};
      function oa(a) {
        if (ja.call(ma, a)) return true;
        if (ja.call(la, a)) return false;
        if (ka.test(a)) return ma[a] = true;
        la[a] = true;
        return false;
      }
      function pa(a, b, c, d) {
        if (null !== c && 0 === c.type) return false;
        switch (typeof b) {
          case "function":
          case "symbol":
            return true;
          case "boolean":
            if (d) return false;
            if (null !== c) return !c.acceptsBooleans;
            a = a.toLowerCase().slice(0, 5);
            return "data-" !== a && "aria-" !== a;
          default:
            return false;
        }
      }
      function qa(a, b, c, d) {
        if (null === b || "undefined" === typeof b || pa(a, b, c, d)) return true;
        if (d) return false;
        if (null !== c) switch (c.type) {
          case 3:
            return !b;
          case 4:
            return false === b;
          case 5:
            return isNaN(b);
          case 6:
            return isNaN(b) || 1 > b;
        }
        return false;
      }
      function v(a, b, c, d, e, f, g) {
        this.acceptsBooleans = 2 === b || 3 === b || 4 === b;
        this.attributeName = d;
        this.attributeNamespace = e;
        this.mustUseProperty = c;
        this.propertyName = a;
        this.type = b;
        this.sanitizeURL = f;
        this.removeEmptyString = g;
      }
      var z = {};
      "children dangerouslySetInnerHTML defaultValue defaultChecked innerHTML suppressContentEditableWarning suppressHydrationWarning style".split(" ").forEach(function(a) {
        z[a] = new v(a, 0, false, a, null, false, false);
      });
      [["acceptCharset", "accept-charset"], ["className", "class"], ["htmlFor", "for"], ["httpEquiv", "http-equiv"]].forEach(function(a) {
        var b = a[0];
        z[b] = new v(b, 1, false, a[1], null, false, false);
      });
      ["contentEditable", "draggable", "spellCheck", "value"].forEach(function(a) {
        z[a] = new v(a, 2, false, a.toLowerCase(), null, false, false);
      });
      ["autoReverse", "externalResourcesRequired", "focusable", "preserveAlpha"].forEach(function(a) {
        z[a] = new v(a, 2, false, a, null, false, false);
      });
      "allowFullScreen async autoFocus autoPlay controls default defer disabled disablePictureInPicture disableRemotePlayback formNoValidate hidden loop noModule noValidate open playsInline readOnly required reversed scoped seamless itemScope".split(" ").forEach(function(a) {
        z[a] = new v(a, 3, false, a.toLowerCase(), null, false, false);
      });
      ["checked", "multiple", "muted", "selected"].forEach(function(a) {
        z[a] = new v(a, 3, true, a, null, false, false);
      });
      ["capture", "download"].forEach(function(a) {
        z[a] = new v(a, 4, false, a, null, false, false);
      });
      ["cols", "rows", "size", "span"].forEach(function(a) {
        z[a] = new v(a, 6, false, a, null, false, false);
      });
      ["rowSpan", "start"].forEach(function(a) {
        z[a] = new v(a, 5, false, a.toLowerCase(), null, false, false);
      });
      var ra = /[\-:]([a-z])/g;
      function sa(a) {
        return a[1].toUpperCase();
      }
      "accent-height alignment-baseline arabic-form baseline-shift cap-height clip-path clip-rule color-interpolation color-interpolation-filters color-profile color-rendering dominant-baseline enable-background fill-opacity fill-rule flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style font-variant font-weight glyph-name glyph-orientation-horizontal glyph-orientation-vertical horiz-adv-x horiz-origin-x image-rendering letter-spacing lighting-color marker-end marker-mid marker-start overline-position overline-thickness paint-order panose-1 pointer-events rendering-intent shape-rendering stop-color stop-opacity strikethrough-position strikethrough-thickness stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering underline-position underline-thickness unicode-bidi unicode-range units-per-em v-alphabetic v-hanging v-ideographic v-mathematical vector-effect vert-adv-y vert-origin-x vert-origin-y word-spacing writing-mode xmlns:xlink x-height".split(" ").forEach(function(a) {
        var b = a.replace(
          ra,
          sa
        );
        z[b] = new v(b, 1, false, a, null, false, false);
      });
      "xlink:actuate xlink:arcrole xlink:role xlink:show xlink:title xlink:type".split(" ").forEach(function(a) {
        var b = a.replace(ra, sa);
        z[b] = new v(b, 1, false, a, "http://www.w3.org/1999/xlink", false, false);
      });
      ["xml:base", "xml:lang", "xml:space"].forEach(function(a) {
        var b = a.replace(ra, sa);
        z[b] = new v(b, 1, false, a, "http://www.w3.org/XML/1998/namespace", false, false);
      });
      ["tabIndex", "crossOrigin"].forEach(function(a) {
        z[a] = new v(a, 1, false, a.toLowerCase(), null, false, false);
      });
      z.xlinkHref = new v("xlinkHref", 1, false, "xlink:href", "http://www.w3.org/1999/xlink", true, false);
      ["src", "href", "action", "formAction"].forEach(function(a) {
        z[a] = new v(a, 1, false, a.toLowerCase(), null, true, true);
      });
      function ta(a, b, c, d) {
        var e = z.hasOwnProperty(b) ? z[b] : null;
        if (null !== e ? 0 !== e.type : d || !(2 < b.length) || "o" !== b[0] && "O" !== b[0] || "n" !== b[1] && "N" !== b[1]) qa(b, c, e, d) && (c = null), d || null === e ? oa(b) && (null === c ? a.removeAttribute(b) : a.setAttribute(b, "" + c)) : e.mustUseProperty ? a[e.propertyName] = null === c ? 3 === e.type ? false : "" : c : (b = e.attributeName, d = e.attributeNamespace, null === c ? a.removeAttribute(b) : (e = e.type, c = 3 === e || 4 === e && true === c ? "" : "" + c, d ? a.setAttributeNS(d, b, c) : a.setAttribute(b, c)));
      }
      var ua = aa.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
      var va = /* @__PURE__ */ Symbol.for("react.element");
      var wa = /* @__PURE__ */ Symbol.for("react.portal");
      var ya = /* @__PURE__ */ Symbol.for("react.fragment");
      var za = /* @__PURE__ */ Symbol.for("react.strict_mode");
      var Aa = /* @__PURE__ */ Symbol.for("react.profiler");
      var Ba = /* @__PURE__ */ Symbol.for("react.provider");
      var Ca = /* @__PURE__ */ Symbol.for("react.context");
      var Da = /* @__PURE__ */ Symbol.for("react.forward_ref");
      var Ea = /* @__PURE__ */ Symbol.for("react.suspense");
      var Fa = /* @__PURE__ */ Symbol.for("react.suspense_list");
      var Ga = /* @__PURE__ */ Symbol.for("react.memo");
      var Ha = /* @__PURE__ */ Symbol.for("react.lazy");
      var Ia = /* @__PURE__ */ Symbol.for("react.offscreen");
      var Ja = Symbol.iterator;
      function Ka(a) {
        if (null === a || "object" !== typeof a) return null;
        a = Ja && a[Ja] || a["@@iterator"];
        return "function" === typeof a ? a : null;
      }
      var A = Object.assign;
      var La;
      function Ma(a) {
        if (void 0 === La) try {
          throw Error();
        } catch (c) {
          var b = c.stack.trim().match(/\n( *(at )?)/);
          La = b && b[1] || "";
        }
        return "\n" + La + a;
      }
      var Na = false;
      function Oa(a, b) {
        if (!a || Na) return "";
        Na = true;
        var c = Error.prepareStackTrace;
        Error.prepareStackTrace = void 0;
        try {
          if (b) if (b = function() {
            throw Error();
          }, Object.defineProperty(b.prototype, "props", { set: function() {
            throw Error();
          } }), "object" === typeof Reflect && Reflect.construct) {
            try {
              Reflect.construct(b, []);
            } catch (l) {
              var d = l;
            }
            Reflect.construct(a, [], b);
          } else {
            try {
              b.call();
            } catch (l) {
              d = l;
            }
            a.call(b.prototype);
          }
          else {
            try {
              throw Error();
            } catch (l) {
              d = l;
            }
            a();
          }
        } catch (l) {
          if (l && d && "string" === typeof l.stack) {
            for (var e = l.stack.split("\n"), f = d.stack.split("\n"), g = e.length - 1, h = f.length - 1; 1 <= g && 0 <= h && e[g] !== f[h]; ) h--;
            for (; 1 <= g && 0 <= h; g--, h--) if (e[g] !== f[h]) {
              if (1 !== g || 1 !== h) {
                do
                  if (g--, h--, 0 > h || e[g] !== f[h]) {
                    var k = "\n" + e[g].replace(" at new ", " at ");
                    a.displayName && k.includes("<anonymous>") && (k = k.replace("<anonymous>", a.displayName));
                    return k;
                  }
                while (1 <= g && 0 <= h);
              }
              break;
            }
          }
        } finally {
          Na = false, Error.prepareStackTrace = c;
        }
        return (a = a ? a.displayName || a.name : "") ? Ma(a) : "";
      }
      function Pa(a) {
        switch (a.tag) {
          case 5:
            return Ma(a.type);
          case 16:
            return Ma("Lazy");
          case 13:
            return Ma("Suspense");
          case 19:
            return Ma("SuspenseList");
          case 0:
          case 2:
          case 15:
            return a = Oa(a.type, false), a;
          case 11:
            return a = Oa(a.type.render, false), a;
          case 1:
            return a = Oa(a.type, true), a;
          default:
            return "";
        }
      }
      function Qa(a) {
        if (null == a) return null;
        if ("function" === typeof a) return a.displayName || a.name || null;
        if ("string" === typeof a) return a;
        switch (a) {
          case ya:
            return "Fragment";
          case wa:
            return "Portal";
          case Aa:
            return "Profiler";
          case za:
            return "StrictMode";
          case Ea:
            return "Suspense";
          case Fa:
            return "SuspenseList";
        }
        if ("object" === typeof a) switch (a.$$typeof) {
          case Ca:
            return (a.displayName || "Context") + ".Consumer";
          case Ba:
            return (a._context.displayName || "Context") + ".Provider";
          case Da:
            var b = a.render;
            a = a.displayName;
            a || (a = b.displayName || b.name || "", a = "" !== a ? "ForwardRef(" + a + ")" : "ForwardRef");
            return a;
          case Ga:
            return b = a.displayName || null, null !== b ? b : Qa(a.type) || "Memo";
          case Ha:
            b = a._payload;
            a = a._init;
            try {
              return Qa(a(b));
            } catch (c) {
            }
        }
        return null;
      }
      function Ra(a) {
        var b = a.type;
        switch (a.tag) {
          case 24:
            return "Cache";
          case 9:
            return (b.displayName || "Context") + ".Consumer";
          case 10:
            return (b._context.displayName || "Context") + ".Provider";
          case 18:
            return "DehydratedFragment";
          case 11:
            return a = b.render, a = a.displayName || a.name || "", b.displayName || ("" !== a ? "ForwardRef(" + a + ")" : "ForwardRef");
          case 7:
            return "Fragment";
          case 5:
            return b;
          case 4:
            return "Portal";
          case 3:
            return "Root";
          case 6:
            return "Text";
          case 16:
            return Qa(b);
          case 8:
            return b === za ? "StrictMode" : "Mode";
          case 22:
            return "Offscreen";
          case 12:
            return "Profiler";
          case 21:
            return "Scope";
          case 13:
            return "Suspense";
          case 19:
            return "SuspenseList";
          case 25:
            return "TracingMarker";
          case 1:
          case 0:
          case 17:
          case 2:
          case 14:
          case 15:
            if ("function" === typeof b) return b.displayName || b.name || null;
            if ("string" === typeof b) return b;
        }
        return null;
      }
      function Sa(a) {
        switch (typeof a) {
          case "boolean":
          case "number":
          case "string":
          case "undefined":
            return a;
          case "object":
            return a;
          default:
            return "";
        }
      }
      function Ta(a) {
        var b = a.type;
        return (a = a.nodeName) && "input" === a.toLowerCase() && ("checkbox" === b || "radio" === b);
      }
      function Ua(a) {
        var b = Ta(a) ? "checked" : "value", c = Object.getOwnPropertyDescriptor(a.constructor.prototype, b), d = "" + a[b];
        if (!a.hasOwnProperty(b) && "undefined" !== typeof c && "function" === typeof c.get && "function" === typeof c.set) {
          var e = c.get, f = c.set;
          Object.defineProperty(a, b, { configurable: true, get: function() {
            return e.call(this);
          }, set: function(a2) {
            d = "" + a2;
            f.call(this, a2);
          } });
          Object.defineProperty(a, b, { enumerable: c.enumerable });
          return { getValue: function() {
            return d;
          }, setValue: function(a2) {
            d = "" + a2;
          }, stopTracking: function() {
            a._valueTracker = null;
            delete a[b];
          } };
        }
      }
      function Va(a) {
        a._valueTracker || (a._valueTracker = Ua(a));
      }
      function Wa(a) {
        if (!a) return false;
        var b = a._valueTracker;
        if (!b) return true;
        var c = b.getValue();
        var d = "";
        a && (d = Ta(a) ? a.checked ? "true" : "false" : a.value);
        a = d;
        return a !== c ? (b.setValue(a), true) : false;
      }
      function Xa(a) {
        a = a || ("undefined" !== typeof document ? document : void 0);
        if ("undefined" === typeof a) return null;
        try {
          return a.activeElement || a.body;
        } catch (b) {
          return a.body;
        }
      }
      function Ya(a, b) {
        var c = b.checked;
        return A({}, b, { defaultChecked: void 0, defaultValue: void 0, value: void 0, checked: null != c ? c : a._wrapperState.initialChecked });
      }
      function Za(a, b) {
        var c = null == b.defaultValue ? "" : b.defaultValue, d = null != b.checked ? b.checked : b.defaultChecked;
        c = Sa(null != b.value ? b.value : c);
        a._wrapperState = { initialChecked: d, initialValue: c, controlled: "checkbox" === b.type || "radio" === b.type ? null != b.checked : null != b.value };
      }
      function ab(a, b) {
        b = b.checked;
        null != b && ta(a, "checked", b, false);
      }
      function bb(a, b) {
        ab(a, b);
        var c = Sa(b.value), d = b.type;
        if (null != c) if ("number" === d) {
          if (0 === c && "" === a.value || a.value != c) a.value = "" + c;
        } else a.value !== "" + c && (a.value = "" + c);
        else if ("submit" === d || "reset" === d) {
          a.removeAttribute("value");
          return;
        }
        b.hasOwnProperty("value") ? cb(a, b.type, c) : b.hasOwnProperty("defaultValue") && cb(a, b.type, Sa(b.defaultValue));
        null == b.checked && null != b.defaultChecked && (a.defaultChecked = !!b.defaultChecked);
      }
      function db(a, b, c) {
        if (b.hasOwnProperty("value") || b.hasOwnProperty("defaultValue")) {
          var d = b.type;
          if (!("submit" !== d && "reset" !== d || void 0 !== b.value && null !== b.value)) return;
          b = "" + a._wrapperState.initialValue;
          c || b === a.value || (a.value = b);
          a.defaultValue = b;
        }
        c = a.name;
        "" !== c && (a.name = "");
        a.defaultChecked = !!a._wrapperState.initialChecked;
        "" !== c && (a.name = c);
      }
      function cb(a, b, c) {
        if ("number" !== b || Xa(a.ownerDocument) !== a) null == c ? a.defaultValue = "" + a._wrapperState.initialValue : a.defaultValue !== "" + c && (a.defaultValue = "" + c);
      }
      var eb = Array.isArray;
      function fb(a, b, c, d) {
        a = a.options;
        if (b) {
          b = {};
          for (var e = 0; e < c.length; e++) b["$" + c[e]] = true;
          for (c = 0; c < a.length; c++) e = b.hasOwnProperty("$" + a[c].value), a[c].selected !== e && (a[c].selected = e), e && d && (a[c].defaultSelected = true);
        } else {
          c = "" + Sa(c);
          b = null;
          for (e = 0; e < a.length; e++) {
            if (a[e].value === c) {
              a[e].selected = true;
              d && (a[e].defaultSelected = true);
              return;
            }
            null !== b || a[e].disabled || (b = a[e]);
          }
          null !== b && (b.selected = true);
        }
      }
      function gb(a, b) {
        if (null != b.dangerouslySetInnerHTML) throw Error(p(91));
        return A({}, b, { value: void 0, defaultValue: void 0, children: "" + a._wrapperState.initialValue });
      }
      function hb(a, b) {
        var c = b.value;
        if (null == c) {
          c = b.children;
          b = b.defaultValue;
          if (null != c) {
            if (null != b) throw Error(p(92));
            if (eb(c)) {
              if (1 < c.length) throw Error(p(93));
              c = c[0];
            }
            b = c;
          }
          null == b && (b = "");
          c = b;
        }
        a._wrapperState = { initialValue: Sa(c) };
      }
      function ib(a, b) {
        var c = Sa(b.value), d = Sa(b.defaultValue);
        null != c && (c = "" + c, c !== a.value && (a.value = c), null == b.defaultValue && a.defaultValue !== c && (a.defaultValue = c));
        null != d && (a.defaultValue = "" + d);
      }
      function jb(a) {
        var b = a.textContent;
        b === a._wrapperState.initialValue && "" !== b && null !== b && (a.value = b);
      }
      function kb(a) {
        switch (a) {
          case "svg":
            return "http://www.w3.org/2000/svg";
          case "math":
            return "http://www.w3.org/1998/Math/MathML";
          default:
            return "http://www.w3.org/1999/xhtml";
        }
      }
      function lb(a, b) {
        return null == a || "http://www.w3.org/1999/xhtml" === a ? kb(b) : "http://www.w3.org/2000/svg" === a && "foreignObject" === b ? "http://www.w3.org/1999/xhtml" : a;
      }
      var mb;
      var nb = (function(a) {
        return "undefined" !== typeof MSApp && MSApp.execUnsafeLocalFunction ? function(b, c, d, e) {
          MSApp.execUnsafeLocalFunction(function() {
            return a(b, c, d, e);
          });
        } : a;
      })(function(a, b) {
        if ("http://www.w3.org/2000/svg" !== a.namespaceURI || "innerHTML" in a) a.innerHTML = b;
        else {
          mb = mb || document.createElement("div");
          mb.innerHTML = "<svg>" + b.valueOf().toString() + "</svg>";
          for (b = mb.firstChild; a.firstChild; ) a.removeChild(a.firstChild);
          for (; b.firstChild; ) a.appendChild(b.firstChild);
        }
      });
      function ob(a, b) {
        if (b) {
          var c = a.firstChild;
          if (c && c === a.lastChild && 3 === c.nodeType) {
            c.nodeValue = b;
            return;
          }
        }
        a.textContent = b;
      }
      var pb = {
        animationIterationCount: true,
        aspectRatio: true,
        borderImageOutset: true,
        borderImageSlice: true,
        borderImageWidth: true,
        boxFlex: true,
        boxFlexGroup: true,
        boxOrdinalGroup: true,
        columnCount: true,
        columns: true,
        flex: true,
        flexGrow: true,
        flexPositive: true,
        flexShrink: true,
        flexNegative: true,
        flexOrder: true,
        gridArea: true,
        gridRow: true,
        gridRowEnd: true,
        gridRowSpan: true,
        gridRowStart: true,
        gridColumn: true,
        gridColumnEnd: true,
        gridColumnSpan: true,
        gridColumnStart: true,
        fontWeight: true,
        lineClamp: true,
        lineHeight: true,
        opacity: true,
        order: true,
        orphans: true,
        tabSize: true,
        widows: true,
        zIndex: true,
        zoom: true,
        fillOpacity: true,
        floodOpacity: true,
        stopOpacity: true,
        strokeDasharray: true,
        strokeDashoffset: true,
        strokeMiterlimit: true,
        strokeOpacity: true,
        strokeWidth: true
      };
      var qb = ["Webkit", "ms", "Moz", "O"];
      Object.keys(pb).forEach(function(a) {
        qb.forEach(function(b) {
          b = b + a.charAt(0).toUpperCase() + a.substring(1);
          pb[b] = pb[a];
        });
      });
      function rb(a, b, c) {
        return null == b || "boolean" === typeof b || "" === b ? "" : c || "number" !== typeof b || 0 === b || pb.hasOwnProperty(a) && pb[a] ? ("" + b).trim() : b + "px";
      }
      function sb(a, b) {
        a = a.style;
        for (var c in b) if (b.hasOwnProperty(c)) {
          var d = 0 === c.indexOf("--"), e = rb(c, b[c], d);
          "float" === c && (c = "cssFloat");
          d ? a.setProperty(c, e) : a[c] = e;
        }
      }
      var tb = A({ menuitem: true }, { area: true, base: true, br: true, col: true, embed: true, hr: true, img: true, input: true, keygen: true, link: true, meta: true, param: true, source: true, track: true, wbr: true });
      function ub(a, b) {
        if (b) {
          if (tb[a] && (null != b.children || null != b.dangerouslySetInnerHTML)) throw Error(p(137, a));
          if (null != b.dangerouslySetInnerHTML) {
            if (null != b.children) throw Error(p(60));
            if ("object" !== typeof b.dangerouslySetInnerHTML || !("__html" in b.dangerouslySetInnerHTML)) throw Error(p(61));
          }
          if (null != b.style && "object" !== typeof b.style) throw Error(p(62));
        }
      }
      function vb(a, b) {
        if (-1 === a.indexOf("-")) return "string" === typeof b.is;
        switch (a) {
          case "annotation-xml":
          case "color-profile":
          case "font-face":
          case "font-face-src":
          case "font-face-uri":
          case "font-face-format":
          case "font-face-name":
          case "missing-glyph":
            return false;
          default:
            return true;
        }
      }
      var wb = null;
      function xb(a) {
        a = a.target || a.srcElement || window;
        a.correspondingUseElement && (a = a.correspondingUseElement);
        return 3 === a.nodeType ? a.parentNode : a;
      }
      var yb = null;
      var zb = null;
      var Ab = null;
      function Bb(a) {
        if (a = Cb(a)) {
          if ("function" !== typeof yb) throw Error(p(280));
          var b = a.stateNode;
          b && (b = Db(b), yb(a.stateNode, a.type, b));
        }
      }
      function Eb(a) {
        zb ? Ab ? Ab.push(a) : Ab = [a] : zb = a;
      }
      function Fb() {
        if (zb) {
          var a = zb, b = Ab;
          Ab = zb = null;
          Bb(a);
          if (b) for (a = 0; a < b.length; a++) Bb(b[a]);
        }
      }
      function Gb(a, b) {
        return a(b);
      }
      function Hb() {
      }
      var Ib = false;
      function Jb(a, b, c) {
        if (Ib) return a(b, c);
        Ib = true;
        try {
          return Gb(a, b, c);
        } finally {
          if (Ib = false, null !== zb || null !== Ab) Hb(), Fb();
        }
      }
      function Kb(a, b) {
        var c = a.stateNode;
        if (null === c) return null;
        var d = Db(c);
        if (null === d) return null;
        c = d[b];
        a: switch (b) {
          case "onClick":
          case "onClickCapture":
          case "onDoubleClick":
          case "onDoubleClickCapture":
          case "onMouseDown":
          case "onMouseDownCapture":
          case "onMouseMove":
          case "onMouseMoveCapture":
          case "onMouseUp":
          case "onMouseUpCapture":
          case "onMouseEnter":
            (d = !d.disabled) || (a = a.type, d = !("button" === a || "input" === a || "select" === a || "textarea" === a));
            a = !d;
            break a;
          default:
            a = false;
        }
        if (a) return null;
        if (c && "function" !== typeof c) throw Error(p(231, b, typeof c));
        return c;
      }
      var Lb = false;
      if (ia) try {
        Mb = {};
        Object.defineProperty(Mb, "passive", { get: function() {
          Lb = true;
        } });
        window.addEventListener("test", Mb, Mb);
        window.removeEventListener("test", Mb, Mb);
      } catch (a) {
        Lb = false;
      }
      var Mb;
      function Nb(a, b, c, d, e, f, g, h, k) {
        var l = Array.prototype.slice.call(arguments, 3);
        try {
          b.apply(c, l);
        } catch (m) {
          this.onError(m);
        }
      }
      var Ob = false;
      var Pb = null;
      var Qb = false;
      var Rb = null;
      var Sb = { onError: function(a) {
        Ob = true;
        Pb = a;
      } };
      function Tb(a, b, c, d, e, f, g, h, k) {
        Ob = false;
        Pb = null;
        Nb.apply(Sb, arguments);
      }
      function Ub(a, b, c, d, e, f, g, h, k) {
        Tb.apply(this, arguments);
        if (Ob) {
          if (Ob) {
            var l = Pb;
            Ob = false;
            Pb = null;
          } else throw Error(p(198));
          Qb || (Qb = true, Rb = l);
        }
      }
      function Vb(a) {
        var b = a, c = a;
        if (a.alternate) for (; b.return; ) b = b.return;
        else {
          a = b;
          do
            b = a, 0 !== (b.flags & 4098) && (c = b.return), a = b.return;
          while (a);
        }
        return 3 === b.tag ? c : null;
      }
      function Wb(a) {
        if (13 === a.tag) {
          var b = a.memoizedState;
          null === b && (a = a.alternate, null !== a && (b = a.memoizedState));
          if (null !== b) return b.dehydrated;
        }
        return null;
      }
      function Xb(a) {
        if (Vb(a) !== a) throw Error(p(188));
      }
      function Yb(a) {
        var b = a.alternate;
        if (!b) {
          b = Vb(a);
          if (null === b) throw Error(p(188));
          return b !== a ? null : a;
        }
        for (var c = a, d = b; ; ) {
          var e = c.return;
          if (null === e) break;
          var f = e.alternate;
          if (null === f) {
            d = e.return;
            if (null !== d) {
              c = d;
              continue;
            }
            break;
          }
          if (e.child === f.child) {
            for (f = e.child; f; ) {
              if (f === c) return Xb(e), a;
              if (f === d) return Xb(e), b;
              f = f.sibling;
            }
            throw Error(p(188));
          }
          if (c.return !== d.return) c = e, d = f;
          else {
            for (var g = false, h = e.child; h; ) {
              if (h === c) {
                g = true;
                c = e;
                d = f;
                break;
              }
              if (h === d) {
                g = true;
                d = e;
                c = f;
                break;
              }
              h = h.sibling;
            }
            if (!g) {
              for (h = f.child; h; ) {
                if (h === c) {
                  g = true;
                  c = f;
                  d = e;
                  break;
                }
                if (h === d) {
                  g = true;
                  d = f;
                  c = e;
                  break;
                }
                h = h.sibling;
              }
              if (!g) throw Error(p(189));
            }
          }
          if (c.alternate !== d) throw Error(p(190));
        }
        if (3 !== c.tag) throw Error(p(188));
        return c.stateNode.current === c ? a : b;
      }
      function Zb(a) {
        a = Yb(a);
        return null !== a ? $b(a) : null;
      }
      function $b(a) {
        if (5 === a.tag || 6 === a.tag) return a;
        for (a = a.child; null !== a; ) {
          var b = $b(a);
          if (null !== b) return b;
          a = a.sibling;
        }
        return null;
      }
      var ac = ca.unstable_scheduleCallback;
      var bc = ca.unstable_cancelCallback;
      var cc = ca.unstable_shouldYield;
      var dc = ca.unstable_requestPaint;
      var B = ca.unstable_now;
      var ec = ca.unstable_getCurrentPriorityLevel;
      var fc = ca.unstable_ImmediatePriority;
      var gc = ca.unstable_UserBlockingPriority;
      var hc = ca.unstable_NormalPriority;
      var ic = ca.unstable_LowPriority;
      var jc = ca.unstable_IdlePriority;
      var kc = null;
      var lc = null;
      function mc(a) {
        if (lc && "function" === typeof lc.onCommitFiberRoot) try {
          lc.onCommitFiberRoot(kc, a, void 0, 128 === (a.current.flags & 128));
        } catch (b) {
        }
      }
      var oc = Math.clz32 ? Math.clz32 : nc;
      var pc = Math.log;
      var qc = Math.LN2;
      function nc(a) {
        a >>>= 0;
        return 0 === a ? 32 : 31 - (pc(a) / qc | 0) | 0;
      }
      var rc = 64;
      var sc = 4194304;
      function tc(a) {
        switch (a & -a) {
          case 1:
            return 1;
          case 2:
            return 2;
          case 4:
            return 4;
          case 8:
            return 8;
          case 16:
            return 16;
          case 32:
            return 32;
          case 64:
          case 128:
          case 256:
          case 512:
          case 1024:
          case 2048:
          case 4096:
          case 8192:
          case 16384:
          case 32768:
          case 65536:
          case 131072:
          case 262144:
          case 524288:
          case 1048576:
          case 2097152:
            return a & 4194240;
          case 4194304:
          case 8388608:
          case 16777216:
          case 33554432:
          case 67108864:
            return a & 130023424;
          case 134217728:
            return 134217728;
          case 268435456:
            return 268435456;
          case 536870912:
            return 536870912;
          case 1073741824:
            return 1073741824;
          default:
            return a;
        }
      }
      function uc(a, b) {
        var c = a.pendingLanes;
        if (0 === c) return 0;
        var d = 0, e = a.suspendedLanes, f = a.pingedLanes, g = c & 268435455;
        if (0 !== g) {
          var h = g & ~e;
          0 !== h ? d = tc(h) : (f &= g, 0 !== f && (d = tc(f)));
        } else g = c & ~e, 0 !== g ? d = tc(g) : 0 !== f && (d = tc(f));
        if (0 === d) return 0;
        if (0 !== b && b !== d && 0 === (b & e) && (e = d & -d, f = b & -b, e >= f || 16 === e && 0 !== (f & 4194240))) return b;
        0 !== (d & 4) && (d |= c & 16);
        b = a.entangledLanes;
        if (0 !== b) for (a = a.entanglements, b &= d; 0 < b; ) c = 31 - oc(b), e = 1 << c, d |= a[c], b &= ~e;
        return d;
      }
      function vc(a, b) {
        switch (a) {
          case 1:
          case 2:
          case 4:
            return b + 250;
          case 8:
          case 16:
          case 32:
          case 64:
          case 128:
          case 256:
          case 512:
          case 1024:
          case 2048:
          case 4096:
          case 8192:
          case 16384:
          case 32768:
          case 65536:
          case 131072:
          case 262144:
          case 524288:
          case 1048576:
          case 2097152:
            return b + 5e3;
          case 4194304:
          case 8388608:
          case 16777216:
          case 33554432:
          case 67108864:
            return -1;
          case 134217728:
          case 268435456:
          case 536870912:
          case 1073741824:
            return -1;
          default:
            return -1;
        }
      }
      function wc(a, b) {
        for (var c = a.suspendedLanes, d = a.pingedLanes, e = a.expirationTimes, f = a.pendingLanes; 0 < f; ) {
          var g = 31 - oc(f), h = 1 << g, k = e[g];
          if (-1 === k) {
            if (0 === (h & c) || 0 !== (h & d)) e[g] = vc(h, b);
          } else k <= b && (a.expiredLanes |= h);
          f &= ~h;
        }
      }
      function xc(a) {
        a = a.pendingLanes & -1073741825;
        return 0 !== a ? a : a & 1073741824 ? 1073741824 : 0;
      }
      function yc() {
        var a = rc;
        rc <<= 1;
        0 === (rc & 4194240) && (rc = 64);
        return a;
      }
      function zc(a) {
        for (var b = [], c = 0; 31 > c; c++) b.push(a);
        return b;
      }
      function Ac(a, b, c) {
        a.pendingLanes |= b;
        536870912 !== b && (a.suspendedLanes = 0, a.pingedLanes = 0);
        a = a.eventTimes;
        b = 31 - oc(b);
        a[b] = c;
      }
      function Bc(a, b) {
        var c = a.pendingLanes & ~b;
        a.pendingLanes = b;
        a.suspendedLanes = 0;
        a.pingedLanes = 0;
        a.expiredLanes &= b;
        a.mutableReadLanes &= b;
        a.entangledLanes &= b;
        b = a.entanglements;
        var d = a.eventTimes;
        for (a = a.expirationTimes; 0 < c; ) {
          var e = 31 - oc(c), f = 1 << e;
          b[e] = 0;
          d[e] = -1;
          a[e] = -1;
          c &= ~f;
        }
      }
      function Cc(a, b) {
        var c = a.entangledLanes |= b;
        for (a = a.entanglements; c; ) {
          var d = 31 - oc(c), e = 1 << d;
          e & b | a[d] & b && (a[d] |= b);
          c &= ~e;
        }
      }
      var C = 0;
      function Dc(a) {
        a &= -a;
        return 1 < a ? 4 < a ? 0 !== (a & 268435455) ? 16 : 536870912 : 4 : 1;
      }
      var Ec;
      var Fc;
      var Gc;
      var Hc;
      var Ic;
      var Jc = false;
      var Kc = [];
      var Lc = null;
      var Mc = null;
      var Nc = null;
      var Oc = /* @__PURE__ */ new Map();
      var Pc = /* @__PURE__ */ new Map();
      var Qc = [];
      var Rc = "mousedown mouseup touchcancel touchend touchstart auxclick dblclick pointercancel pointerdown pointerup dragend dragstart drop compositionend compositionstart keydown keypress keyup input textInput copy cut paste click change contextmenu reset submit".split(" ");
      function Sc(a, b) {
        switch (a) {
          case "focusin":
          case "focusout":
            Lc = null;
            break;
          case "dragenter":
          case "dragleave":
            Mc = null;
            break;
          case "mouseover":
          case "mouseout":
            Nc = null;
            break;
          case "pointerover":
          case "pointerout":
            Oc.delete(b.pointerId);
            break;
          case "gotpointercapture":
          case "lostpointercapture":
            Pc.delete(b.pointerId);
        }
      }
      function Tc(a, b, c, d, e, f) {
        if (null === a || a.nativeEvent !== f) return a = { blockedOn: b, domEventName: c, eventSystemFlags: d, nativeEvent: f, targetContainers: [e] }, null !== b && (b = Cb(b), null !== b && Fc(b)), a;
        a.eventSystemFlags |= d;
        b = a.targetContainers;
        null !== e && -1 === b.indexOf(e) && b.push(e);
        return a;
      }
      function Uc(a, b, c, d, e) {
        switch (b) {
          case "focusin":
            return Lc = Tc(Lc, a, b, c, d, e), true;
          case "dragenter":
            return Mc = Tc(Mc, a, b, c, d, e), true;
          case "mouseover":
            return Nc = Tc(Nc, a, b, c, d, e), true;
          case "pointerover":
            var f = e.pointerId;
            Oc.set(f, Tc(Oc.get(f) || null, a, b, c, d, e));
            return true;
          case "gotpointercapture":
            return f = e.pointerId, Pc.set(f, Tc(Pc.get(f) || null, a, b, c, d, e)), true;
        }
        return false;
      }
      function Vc(a) {
        var b = Wc(a.target);
        if (null !== b) {
          var c = Vb(b);
          if (null !== c) {
            if (b = c.tag, 13 === b) {
              if (b = Wb(c), null !== b) {
                a.blockedOn = b;
                Ic(a.priority, function() {
                  Gc(c);
                });
                return;
              }
            } else if (3 === b && c.stateNode.current.memoizedState.isDehydrated) {
              a.blockedOn = 3 === c.tag ? c.stateNode.containerInfo : null;
              return;
            }
          }
        }
        a.blockedOn = null;
      }
      function Xc(a) {
        if (null !== a.blockedOn) return false;
        for (var b = a.targetContainers; 0 < b.length; ) {
          var c = Yc(a.domEventName, a.eventSystemFlags, b[0], a.nativeEvent);
          if (null === c) {
            c = a.nativeEvent;
            var d = new c.constructor(c.type, c);
            wb = d;
            c.target.dispatchEvent(d);
            wb = null;
          } else return b = Cb(c), null !== b && Fc(b), a.blockedOn = c, false;
          b.shift();
        }
        return true;
      }
      function Zc(a, b, c) {
        Xc(a) && c.delete(b);
      }
      function $c() {
        Jc = false;
        null !== Lc && Xc(Lc) && (Lc = null);
        null !== Mc && Xc(Mc) && (Mc = null);
        null !== Nc && Xc(Nc) && (Nc = null);
        Oc.forEach(Zc);
        Pc.forEach(Zc);
      }
      function ad(a, b) {
        a.blockedOn === b && (a.blockedOn = null, Jc || (Jc = true, ca.unstable_scheduleCallback(ca.unstable_NormalPriority, $c)));
      }
      function bd(a) {
        function b(b2) {
          return ad(b2, a);
        }
        if (0 < Kc.length) {
          ad(Kc[0], a);
          for (var c = 1; c < Kc.length; c++) {
            var d = Kc[c];
            d.blockedOn === a && (d.blockedOn = null);
          }
        }
        null !== Lc && ad(Lc, a);
        null !== Mc && ad(Mc, a);
        null !== Nc && ad(Nc, a);
        Oc.forEach(b);
        Pc.forEach(b);
        for (c = 0; c < Qc.length; c++) d = Qc[c], d.blockedOn === a && (d.blockedOn = null);
        for (; 0 < Qc.length && (c = Qc[0], null === c.blockedOn); ) Vc(c), null === c.blockedOn && Qc.shift();
      }
      var cd = ua.ReactCurrentBatchConfig;
      var dd = true;
      function ed(a, b, c, d) {
        var e = C, f = cd.transition;
        cd.transition = null;
        try {
          C = 1, fd(a, b, c, d);
        } finally {
          C = e, cd.transition = f;
        }
      }
      function gd(a, b, c, d) {
        var e = C, f = cd.transition;
        cd.transition = null;
        try {
          C = 4, fd(a, b, c, d);
        } finally {
          C = e, cd.transition = f;
        }
      }
      function fd(a, b, c, d) {
        if (dd) {
          var e = Yc(a, b, c, d);
          if (null === e) hd(a, b, d, id, c), Sc(a, d);
          else if (Uc(e, a, b, c, d)) d.stopPropagation();
          else if (Sc(a, d), b & 4 && -1 < Rc.indexOf(a)) {
            for (; null !== e; ) {
              var f = Cb(e);
              null !== f && Ec(f);
              f = Yc(a, b, c, d);
              null === f && hd(a, b, d, id, c);
              if (f === e) break;
              e = f;
            }
            null !== e && d.stopPropagation();
          } else hd(a, b, d, null, c);
        }
      }
      var id = null;
      function Yc(a, b, c, d) {
        id = null;
        a = xb(d);
        a = Wc(a);
        if (null !== a) if (b = Vb(a), null === b) a = null;
        else if (c = b.tag, 13 === c) {
          a = Wb(b);
          if (null !== a) return a;
          a = null;
        } else if (3 === c) {
          if (b.stateNode.current.memoizedState.isDehydrated) return 3 === b.tag ? b.stateNode.containerInfo : null;
          a = null;
        } else b !== a && (a = null);
        id = a;
        return null;
      }
      function jd(a) {
        switch (a) {
          case "cancel":
          case "click":
          case "close":
          case "contextmenu":
          case "copy":
          case "cut":
          case "auxclick":
          case "dblclick":
          case "dragend":
          case "dragstart":
          case "drop":
          case "focusin":
          case "focusout":
          case "input":
          case "invalid":
          case "keydown":
          case "keypress":
          case "keyup":
          case "mousedown":
          case "mouseup":
          case "paste":
          case "pause":
          case "play":
          case "pointercancel":
          case "pointerdown":
          case "pointerup":
          case "ratechange":
          case "reset":
          case "resize":
          case "seeked":
          case "submit":
          case "touchcancel":
          case "touchend":
          case "touchstart":
          case "volumechange":
          case "change":
          case "selectionchange":
          case "textInput":
          case "compositionstart":
          case "compositionend":
          case "compositionupdate":
          case "beforeblur":
          case "afterblur":
          case "beforeinput":
          case "blur":
          case "fullscreenchange":
          case "focus":
          case "hashchange":
          case "popstate":
          case "select":
          case "selectstart":
            return 1;
          case "drag":
          case "dragenter":
          case "dragexit":
          case "dragleave":
          case "dragover":
          case "mousemove":
          case "mouseout":
          case "mouseover":
          case "pointermove":
          case "pointerout":
          case "pointerover":
          case "scroll":
          case "toggle":
          case "touchmove":
          case "wheel":
          case "mouseenter":
          case "mouseleave":
          case "pointerenter":
          case "pointerleave":
            return 4;
          case "message":
            switch (ec()) {
              case fc:
                return 1;
              case gc:
                return 4;
              case hc:
              case ic:
                return 16;
              case jc:
                return 536870912;
              default:
                return 16;
            }
          default:
            return 16;
        }
      }
      var kd = null;
      var ld = null;
      var md = null;
      function nd() {
        if (md) return md;
        var a, b = ld, c = b.length, d, e = "value" in kd ? kd.value : kd.textContent, f = e.length;
        for (a = 0; a < c && b[a] === e[a]; a++) ;
        var g = c - a;
        for (d = 1; d <= g && b[c - d] === e[f - d]; d++) ;
        return md = e.slice(a, 1 < d ? 1 - d : void 0);
      }
      function od(a) {
        var b = a.keyCode;
        "charCode" in a ? (a = a.charCode, 0 === a && 13 === b && (a = 13)) : a = b;
        10 === a && (a = 13);
        return 32 <= a || 13 === a ? a : 0;
      }
      function pd() {
        return true;
      }
      function qd() {
        return false;
      }
      function rd(a) {
        function b(b2, d, e, f, g) {
          this._reactName = b2;
          this._targetInst = e;
          this.type = d;
          this.nativeEvent = f;
          this.target = g;
          this.currentTarget = null;
          for (var c in a) a.hasOwnProperty(c) && (b2 = a[c], this[c] = b2 ? b2(f) : f[c]);
          this.isDefaultPrevented = (null != f.defaultPrevented ? f.defaultPrevented : false === f.returnValue) ? pd : qd;
          this.isPropagationStopped = qd;
          return this;
        }
        A(b.prototype, { preventDefault: function() {
          this.defaultPrevented = true;
          var a2 = this.nativeEvent;
          a2 && (a2.preventDefault ? a2.preventDefault() : "unknown" !== typeof a2.returnValue && (a2.returnValue = false), this.isDefaultPrevented = pd);
        }, stopPropagation: function() {
          var a2 = this.nativeEvent;
          a2 && (a2.stopPropagation ? a2.stopPropagation() : "unknown" !== typeof a2.cancelBubble && (a2.cancelBubble = true), this.isPropagationStopped = pd);
        }, persist: function() {
        }, isPersistent: pd });
        return b;
      }
      var sd = { eventPhase: 0, bubbles: 0, cancelable: 0, timeStamp: function(a) {
        return a.timeStamp || Date.now();
      }, defaultPrevented: 0, isTrusted: 0 };
      var td = rd(sd);
      var ud = A({}, sd, { view: 0, detail: 0 });
      var vd = rd(ud);
      var wd;
      var xd;
      var yd;
      var Ad = A({}, ud, { screenX: 0, screenY: 0, clientX: 0, clientY: 0, pageX: 0, pageY: 0, ctrlKey: 0, shiftKey: 0, altKey: 0, metaKey: 0, getModifierState: zd, button: 0, buttons: 0, relatedTarget: function(a) {
        return void 0 === a.relatedTarget ? a.fromElement === a.srcElement ? a.toElement : a.fromElement : a.relatedTarget;
      }, movementX: function(a) {
        if ("movementX" in a) return a.movementX;
        a !== yd && (yd && "mousemove" === a.type ? (wd = a.screenX - yd.screenX, xd = a.screenY - yd.screenY) : xd = wd = 0, yd = a);
        return wd;
      }, movementY: function(a) {
        return "movementY" in a ? a.movementY : xd;
      } });
      var Bd = rd(Ad);
      var Cd = A({}, Ad, { dataTransfer: 0 });
      var Dd = rd(Cd);
      var Ed = A({}, ud, { relatedTarget: 0 });
      var Fd = rd(Ed);
      var Gd = A({}, sd, { animationName: 0, elapsedTime: 0, pseudoElement: 0 });
      var Hd = rd(Gd);
      var Id = A({}, sd, { clipboardData: function(a) {
        return "clipboardData" in a ? a.clipboardData : window.clipboardData;
      } });
      var Jd = rd(Id);
      var Kd = A({}, sd, { data: 0 });
      var Ld = rd(Kd);
      var Md = {
        Esc: "Escape",
        Spacebar: " ",
        Left: "ArrowLeft",
        Up: "ArrowUp",
        Right: "ArrowRight",
        Down: "ArrowDown",
        Del: "Delete",
        Win: "OS",
        Menu: "ContextMenu",
        Apps: "ContextMenu",
        Scroll: "ScrollLock",
        MozPrintableKey: "Unidentified"
      };
      var Nd = {
        8: "Backspace",
        9: "Tab",
        12: "Clear",
        13: "Enter",
        16: "Shift",
        17: "Control",
        18: "Alt",
        19: "Pause",
        20: "CapsLock",
        27: "Escape",
        32: " ",
        33: "PageUp",
        34: "PageDown",
        35: "End",
        36: "Home",
        37: "ArrowLeft",
        38: "ArrowUp",
        39: "ArrowRight",
        40: "ArrowDown",
        45: "Insert",
        46: "Delete",
        112: "F1",
        113: "F2",
        114: "F3",
        115: "F4",
        116: "F5",
        117: "F6",
        118: "F7",
        119: "F8",
        120: "F9",
        121: "F10",
        122: "F11",
        123: "F12",
        144: "NumLock",
        145: "ScrollLock",
        224: "Meta"
      };
      var Od = { Alt: "altKey", Control: "ctrlKey", Meta: "metaKey", Shift: "shiftKey" };
      function Pd(a) {
        var b = this.nativeEvent;
        return b.getModifierState ? b.getModifierState(a) : (a = Od[a]) ? !!b[a] : false;
      }
      function zd() {
        return Pd;
      }
      var Qd = A({}, ud, { key: function(a) {
        if (a.key) {
          var b = Md[a.key] || a.key;
          if ("Unidentified" !== b) return b;
        }
        return "keypress" === a.type ? (a = od(a), 13 === a ? "Enter" : String.fromCharCode(a)) : "keydown" === a.type || "keyup" === a.type ? Nd[a.keyCode] || "Unidentified" : "";
      }, code: 0, location: 0, ctrlKey: 0, shiftKey: 0, altKey: 0, metaKey: 0, repeat: 0, locale: 0, getModifierState: zd, charCode: function(a) {
        return "keypress" === a.type ? od(a) : 0;
      }, keyCode: function(a) {
        return "keydown" === a.type || "keyup" === a.type ? a.keyCode : 0;
      }, which: function(a) {
        return "keypress" === a.type ? od(a) : "keydown" === a.type || "keyup" === a.type ? a.keyCode : 0;
      } });
      var Rd = rd(Qd);
      var Sd = A({}, Ad, { pointerId: 0, width: 0, height: 0, pressure: 0, tangentialPressure: 0, tiltX: 0, tiltY: 0, twist: 0, pointerType: 0, isPrimary: 0 });
      var Td = rd(Sd);
      var Ud = A({}, ud, { touches: 0, targetTouches: 0, changedTouches: 0, altKey: 0, metaKey: 0, ctrlKey: 0, shiftKey: 0, getModifierState: zd });
      var Vd = rd(Ud);
      var Wd = A({}, sd, { propertyName: 0, elapsedTime: 0, pseudoElement: 0 });
      var Xd = rd(Wd);
      var Yd = A({}, Ad, {
        deltaX: function(a) {
          return "deltaX" in a ? a.deltaX : "wheelDeltaX" in a ? -a.wheelDeltaX : 0;
        },
        deltaY: function(a) {
          return "deltaY" in a ? a.deltaY : "wheelDeltaY" in a ? -a.wheelDeltaY : "wheelDelta" in a ? -a.wheelDelta : 0;
        },
        deltaZ: 0,
        deltaMode: 0
      });
      var Zd = rd(Yd);
      var $d = [9, 13, 27, 32];
      var ae = ia && "CompositionEvent" in window;
      var be = null;
      ia && "documentMode" in document && (be = document.documentMode);
      var ce = ia && "TextEvent" in window && !be;
      var de = ia && (!ae || be && 8 < be && 11 >= be);
      var ee = String.fromCharCode(32);
      var fe = false;
      function ge(a, b) {
        switch (a) {
          case "keyup":
            return -1 !== $d.indexOf(b.keyCode);
          case "keydown":
            return 229 !== b.keyCode;
          case "keypress":
          case "mousedown":
          case "focusout":
            return true;
          default:
            return false;
        }
      }
      function he(a) {
        a = a.detail;
        return "object" === typeof a && "data" in a ? a.data : null;
      }
      var ie = false;
      function je(a, b) {
        switch (a) {
          case "compositionend":
            return he(b);
          case "keypress":
            if (32 !== b.which) return null;
            fe = true;
            return ee;
          case "textInput":
            return a = b.data, a === ee && fe ? null : a;
          default:
            return null;
        }
      }
      function ke(a, b) {
        if (ie) return "compositionend" === a || !ae && ge(a, b) ? (a = nd(), md = ld = kd = null, ie = false, a) : null;
        switch (a) {
          case "paste":
            return null;
          case "keypress":
            if (!(b.ctrlKey || b.altKey || b.metaKey) || b.ctrlKey && b.altKey) {
              if (b.char && 1 < b.char.length) return b.char;
              if (b.which) return String.fromCharCode(b.which);
            }
            return null;
          case "compositionend":
            return de && "ko" !== b.locale ? null : b.data;
          default:
            return null;
        }
      }
      var le = { color: true, date: true, datetime: true, "datetime-local": true, email: true, month: true, number: true, password: true, range: true, search: true, tel: true, text: true, time: true, url: true, week: true };
      function me(a) {
        var b = a && a.nodeName && a.nodeName.toLowerCase();
        return "input" === b ? !!le[a.type] : "textarea" === b ? true : false;
      }
      function ne(a, b, c, d) {
        Eb(d);
        b = oe(b, "onChange");
        0 < b.length && (c = new td("onChange", "change", null, c, d), a.push({ event: c, listeners: b }));
      }
      var pe = null;
      var qe = null;
      function re(a) {
        se(a, 0);
      }
      function te(a) {
        var b = ue(a);
        if (Wa(b)) return a;
      }
      function ve(a, b) {
        if ("change" === a) return b;
      }
      var we = false;
      if (ia) {
        if (ia) {
          ye = "oninput" in document;
          if (!ye) {
            ze = document.createElement("div");
            ze.setAttribute("oninput", "return;");
            ye = "function" === typeof ze.oninput;
          }
          xe = ye;
        } else xe = false;
        we = xe && (!document.documentMode || 9 < document.documentMode);
      }
      var xe;
      var ye;
      var ze;
      function Ae() {
        pe && (pe.detachEvent("onpropertychange", Be), qe = pe = null);
      }
      function Be(a) {
        if ("value" === a.propertyName && te(qe)) {
          var b = [];
          ne(b, qe, a, xb(a));
          Jb(re, b);
        }
      }
      function Ce(a, b, c) {
        "focusin" === a ? (Ae(), pe = b, qe = c, pe.attachEvent("onpropertychange", Be)) : "focusout" === a && Ae();
      }
      function De(a) {
        if ("selectionchange" === a || "keyup" === a || "keydown" === a) return te(qe);
      }
      function Ee(a, b) {
        if ("click" === a) return te(b);
      }
      function Fe(a, b) {
        if ("input" === a || "change" === a) return te(b);
      }
      function Ge(a, b) {
        return a === b && (0 !== a || 1 / a === 1 / b) || a !== a && b !== b;
      }
      var He = "function" === typeof Object.is ? Object.is : Ge;
      function Ie(a, b) {
        if (He(a, b)) return true;
        if ("object" !== typeof a || null === a || "object" !== typeof b || null === b) return false;
        var c = Object.keys(a), d = Object.keys(b);
        if (c.length !== d.length) return false;
        for (d = 0; d < c.length; d++) {
          var e = c[d];
          if (!ja.call(b, e) || !He(a[e], b[e])) return false;
        }
        return true;
      }
      function Je(a) {
        for (; a && a.firstChild; ) a = a.firstChild;
        return a;
      }
      function Ke(a, b) {
        var c = Je(a);
        a = 0;
        for (var d; c; ) {
          if (3 === c.nodeType) {
            d = a + c.textContent.length;
            if (a <= b && d >= b) return { node: c, offset: b - a };
            a = d;
          }
          a: {
            for (; c; ) {
              if (c.nextSibling) {
                c = c.nextSibling;
                break a;
              }
              c = c.parentNode;
            }
            c = void 0;
          }
          c = Je(c);
        }
      }
      function Le(a, b) {
        return a && b ? a === b ? true : a && 3 === a.nodeType ? false : b && 3 === b.nodeType ? Le(a, b.parentNode) : "contains" in a ? a.contains(b) : a.compareDocumentPosition ? !!(a.compareDocumentPosition(b) & 16) : false : false;
      }
      function Me() {
        for (var a = window, b = Xa(); b instanceof a.HTMLIFrameElement; ) {
          try {
            var c = "string" === typeof b.contentWindow.location.href;
          } catch (d) {
            c = false;
          }
          if (c) a = b.contentWindow;
          else break;
          b = Xa(a.document);
        }
        return b;
      }
      function Ne(a) {
        var b = a && a.nodeName && a.nodeName.toLowerCase();
        return b && ("input" === b && ("text" === a.type || "search" === a.type || "tel" === a.type || "url" === a.type || "password" === a.type) || "textarea" === b || "true" === a.contentEditable);
      }
      function Oe(a) {
        var b = Me(), c = a.focusedElem, d = a.selectionRange;
        if (b !== c && c && c.ownerDocument && Le(c.ownerDocument.documentElement, c)) {
          if (null !== d && Ne(c)) {
            if (b = d.start, a = d.end, void 0 === a && (a = b), "selectionStart" in c) c.selectionStart = b, c.selectionEnd = Math.min(a, c.value.length);
            else if (a = (b = c.ownerDocument || document) && b.defaultView || window, a.getSelection) {
              a = a.getSelection();
              var e = c.textContent.length, f = Math.min(d.start, e);
              d = void 0 === d.end ? f : Math.min(d.end, e);
              !a.extend && f > d && (e = d, d = f, f = e);
              e = Ke(c, f);
              var g = Ke(
                c,
                d
              );
              e && g && (1 !== a.rangeCount || a.anchorNode !== e.node || a.anchorOffset !== e.offset || a.focusNode !== g.node || a.focusOffset !== g.offset) && (b = b.createRange(), b.setStart(e.node, e.offset), a.removeAllRanges(), f > d ? (a.addRange(b), a.extend(g.node, g.offset)) : (b.setEnd(g.node, g.offset), a.addRange(b)));
            }
          }
          b = [];
          for (a = c; a = a.parentNode; ) 1 === a.nodeType && b.push({ element: a, left: a.scrollLeft, top: a.scrollTop });
          "function" === typeof c.focus && c.focus();
          for (c = 0; c < b.length; c++) a = b[c], a.element.scrollLeft = a.left, a.element.scrollTop = a.top;
        }
      }
      var Pe = ia && "documentMode" in document && 11 >= document.documentMode;
      var Qe = null;
      var Re = null;
      var Se = null;
      var Te = false;
      function Ue(a, b, c) {
        var d = c.window === c ? c.document : 9 === c.nodeType ? c : c.ownerDocument;
        Te || null == Qe || Qe !== Xa(d) || (d = Qe, "selectionStart" in d && Ne(d) ? d = { start: d.selectionStart, end: d.selectionEnd } : (d = (d.ownerDocument && d.ownerDocument.defaultView || window).getSelection(), d = { anchorNode: d.anchorNode, anchorOffset: d.anchorOffset, focusNode: d.focusNode, focusOffset: d.focusOffset }), Se && Ie(Se, d) || (Se = d, d = oe(Re, "onSelect"), 0 < d.length && (b = new td("onSelect", "select", null, b, c), a.push({ event: b, listeners: d }), b.target = Qe)));
      }
      function Ve(a, b) {
        var c = {};
        c[a.toLowerCase()] = b.toLowerCase();
        c["Webkit" + a] = "webkit" + b;
        c["Moz" + a] = "moz" + b;
        return c;
      }
      var We = { animationend: Ve("Animation", "AnimationEnd"), animationiteration: Ve("Animation", "AnimationIteration"), animationstart: Ve("Animation", "AnimationStart"), transitionend: Ve("Transition", "TransitionEnd") };
      var Xe = {};
      var Ye = {};
      ia && (Ye = document.createElement("div").style, "AnimationEvent" in window || (delete We.animationend.animation, delete We.animationiteration.animation, delete We.animationstart.animation), "TransitionEvent" in window || delete We.transitionend.transition);
      function Ze(a) {
        if (Xe[a]) return Xe[a];
        if (!We[a]) return a;
        var b = We[a], c;
        for (c in b) if (b.hasOwnProperty(c) && c in Ye) return Xe[a] = b[c];
        return a;
      }
      var $e = Ze("animationend");
      var af = Ze("animationiteration");
      var bf = Ze("animationstart");
      var cf = Ze("transitionend");
      var df = /* @__PURE__ */ new Map();
      var ef = "abort auxClick cancel canPlay canPlayThrough click close contextMenu copy cut drag dragEnd dragEnter dragExit dragLeave dragOver dragStart drop durationChange emptied encrypted ended error gotPointerCapture input invalid keyDown keyPress keyUp load loadedData loadedMetadata loadStart lostPointerCapture mouseDown mouseMove mouseOut mouseOver mouseUp paste pause play playing pointerCancel pointerDown pointerMove pointerOut pointerOver pointerUp progress rateChange reset resize seeked seeking stalled submit suspend timeUpdate touchCancel touchEnd touchStart volumeChange scroll toggle touchMove waiting wheel".split(" ");
      function ff(a, b) {
        df.set(a, b);
        fa(b, [a]);
      }
      for (gf = 0; gf < ef.length; gf++) {
        hf = ef[gf], jf = hf.toLowerCase(), kf = hf[0].toUpperCase() + hf.slice(1);
        ff(jf, "on" + kf);
      }
      var hf;
      var jf;
      var kf;
      var gf;
      ff($e, "onAnimationEnd");
      ff(af, "onAnimationIteration");
      ff(bf, "onAnimationStart");
      ff("dblclick", "onDoubleClick");
      ff("focusin", "onFocus");
      ff("focusout", "onBlur");
      ff(cf, "onTransitionEnd");
      ha("onMouseEnter", ["mouseout", "mouseover"]);
      ha("onMouseLeave", ["mouseout", "mouseover"]);
      ha("onPointerEnter", ["pointerout", "pointerover"]);
      ha("onPointerLeave", ["pointerout", "pointerover"]);
      fa("onChange", "change click focusin focusout input keydown keyup selectionchange".split(" "));
      fa("onSelect", "focusout contextmenu dragend focusin keydown keyup mousedown mouseup selectionchange".split(" "));
      fa("onBeforeInput", ["compositionend", "keypress", "textInput", "paste"]);
      fa("onCompositionEnd", "compositionend focusout keydown keypress keyup mousedown".split(" "));
      fa("onCompositionStart", "compositionstart focusout keydown keypress keyup mousedown".split(" "));
      fa("onCompositionUpdate", "compositionupdate focusout keydown keypress keyup mousedown".split(" "));
      var lf = "abort canplay canplaythrough durationchange emptied encrypted ended error loadeddata loadedmetadata loadstart pause play playing progress ratechange resize seeked seeking stalled suspend timeupdate volumechange waiting".split(" ");
      var mf = new Set("cancel close invalid load scroll toggle".split(" ").concat(lf));
      function nf(a, b, c) {
        var d = a.type || "unknown-event";
        a.currentTarget = c;
        Ub(d, b, void 0, a);
        a.currentTarget = null;
      }
      function se(a, b) {
        b = 0 !== (b & 4);
        for (var c = 0; c < a.length; c++) {
          var d = a[c], e = d.event;
          d = d.listeners;
          a: {
            var f = void 0;
            if (b) for (var g = d.length - 1; 0 <= g; g--) {
              var h = d[g], k = h.instance, l = h.currentTarget;
              h = h.listener;
              if (k !== f && e.isPropagationStopped()) break a;
              nf(e, h, l);
              f = k;
            }
            else for (g = 0; g < d.length; g++) {
              h = d[g];
              k = h.instance;
              l = h.currentTarget;
              h = h.listener;
              if (k !== f && e.isPropagationStopped()) break a;
              nf(e, h, l);
              f = k;
            }
          }
        }
        if (Qb) throw a = Rb, Qb = false, Rb = null, a;
      }
      function D(a, b) {
        var c = b[of];
        void 0 === c && (c = b[of] = /* @__PURE__ */ new Set());
        var d = a + "__bubble";
        c.has(d) || (pf(b, a, 2, false), c.add(d));
      }
      function qf(a, b, c) {
        var d = 0;
        b && (d |= 4);
        pf(c, a, d, b);
      }
      var rf = "_reactListening" + Math.random().toString(36).slice(2);
      function sf(a) {
        if (!a[rf]) {
          a[rf] = true;
          da.forEach(function(b2) {
            "selectionchange" !== b2 && (mf.has(b2) || qf(b2, false, a), qf(b2, true, a));
          });
          var b = 9 === a.nodeType ? a : a.ownerDocument;
          null === b || b[rf] || (b[rf] = true, qf("selectionchange", false, b));
        }
      }
      function pf(a, b, c, d) {
        switch (jd(b)) {
          case 1:
            var e = ed;
            break;
          case 4:
            e = gd;
            break;
          default:
            e = fd;
        }
        c = e.bind(null, b, c, a);
        e = void 0;
        !Lb || "touchstart" !== b && "touchmove" !== b && "wheel" !== b || (e = true);
        d ? void 0 !== e ? a.addEventListener(b, c, { capture: true, passive: e }) : a.addEventListener(b, c, true) : void 0 !== e ? a.addEventListener(b, c, { passive: e }) : a.addEventListener(b, c, false);
      }
      function hd(a, b, c, d, e) {
        var f = d;
        if (0 === (b & 1) && 0 === (b & 2) && null !== d) a: for (; ; ) {
          if (null === d) return;
          var g = d.tag;
          if (3 === g || 4 === g) {
            var h = d.stateNode.containerInfo;
            if (h === e || 8 === h.nodeType && h.parentNode === e) break;
            if (4 === g) for (g = d.return; null !== g; ) {
              var k = g.tag;
              if (3 === k || 4 === k) {
                if (k = g.stateNode.containerInfo, k === e || 8 === k.nodeType && k.parentNode === e) return;
              }
              g = g.return;
            }
            for (; null !== h; ) {
              g = Wc(h);
              if (null === g) return;
              k = g.tag;
              if (5 === k || 6 === k) {
                d = f = g;
                continue a;
              }
              h = h.parentNode;
            }
          }
          d = d.return;
        }
        Jb(function() {
          var d2 = f, e2 = xb(c), g2 = [];
          a: {
            var h2 = df.get(a);
            if (void 0 !== h2) {
              var k2 = td, n = a;
              switch (a) {
                case "keypress":
                  if (0 === od(c)) break a;
                case "keydown":
                case "keyup":
                  k2 = Rd;
                  break;
                case "focusin":
                  n = "focus";
                  k2 = Fd;
                  break;
                case "focusout":
                  n = "blur";
                  k2 = Fd;
                  break;
                case "beforeblur":
                case "afterblur":
                  k2 = Fd;
                  break;
                case "click":
                  if (2 === c.button) break a;
                case "auxclick":
                case "dblclick":
                case "mousedown":
                case "mousemove":
                case "mouseup":
                case "mouseout":
                case "mouseover":
                case "contextmenu":
                  k2 = Bd;
                  break;
                case "drag":
                case "dragend":
                case "dragenter":
                case "dragexit":
                case "dragleave":
                case "dragover":
                case "dragstart":
                case "drop":
                  k2 = Dd;
                  break;
                case "touchcancel":
                case "touchend":
                case "touchmove":
                case "touchstart":
                  k2 = Vd;
                  break;
                case $e:
                case af:
                case bf:
                  k2 = Hd;
                  break;
                case cf:
                  k2 = Xd;
                  break;
                case "scroll":
                  k2 = vd;
                  break;
                case "wheel":
                  k2 = Zd;
                  break;
                case "copy":
                case "cut":
                case "paste":
                  k2 = Jd;
                  break;
                case "gotpointercapture":
                case "lostpointercapture":
                case "pointercancel":
                case "pointerdown":
                case "pointermove":
                case "pointerout":
                case "pointerover":
                case "pointerup":
                  k2 = Td;
              }
              var t = 0 !== (b & 4), J = !t && "scroll" === a, x = t ? null !== h2 ? h2 + "Capture" : null : h2;
              t = [];
              for (var w = d2, u; null !== w; ) {
                u = w;
                var F = u.stateNode;
                5 === u.tag && null !== F && (u = F, null !== x && (F = Kb(w, x), null != F && t.push(tf(w, F, u))));
                if (J) break;
                w = w.return;
              }
              0 < t.length && (h2 = new k2(h2, n, null, c, e2), g2.push({ event: h2, listeners: t }));
            }
          }
          if (0 === (b & 7)) {
            a: {
              h2 = "mouseover" === a || "pointerover" === a;
              k2 = "mouseout" === a || "pointerout" === a;
              if (h2 && c !== wb && (n = c.relatedTarget || c.fromElement) && (Wc(n) || n[uf])) break a;
              if (k2 || h2) {
                h2 = e2.window === e2 ? e2 : (h2 = e2.ownerDocument) ? h2.defaultView || h2.parentWindow : window;
                if (k2) {
                  if (n = c.relatedTarget || c.toElement, k2 = d2, n = n ? Wc(n) : null, null !== n && (J = Vb(n), n !== J || 5 !== n.tag && 6 !== n.tag)) n = null;
                } else k2 = null, n = d2;
                if (k2 !== n) {
                  t = Bd;
                  F = "onMouseLeave";
                  x = "onMouseEnter";
                  w = "mouse";
                  if ("pointerout" === a || "pointerover" === a) t = Td, F = "onPointerLeave", x = "onPointerEnter", w = "pointer";
                  J = null == k2 ? h2 : ue(k2);
                  u = null == n ? h2 : ue(n);
                  h2 = new t(F, w + "leave", k2, c, e2);
                  h2.target = J;
                  h2.relatedTarget = u;
                  F = null;
                  Wc(e2) === d2 && (t = new t(x, w + "enter", n, c, e2), t.target = u, t.relatedTarget = J, F = t);
                  J = F;
                  if (k2 && n) b: {
                    t = k2;
                    x = n;
                    w = 0;
                    for (u = t; u; u = vf(u)) w++;
                    u = 0;
                    for (F = x; F; F = vf(F)) u++;
                    for (; 0 < w - u; ) t = vf(t), w--;
                    for (; 0 < u - w; ) x = vf(x), u--;
                    for (; w--; ) {
                      if (t === x || null !== x && t === x.alternate) break b;
                      t = vf(t);
                      x = vf(x);
                    }
                    t = null;
                  }
                  else t = null;
                  null !== k2 && wf(g2, h2, k2, t, false);
                  null !== n && null !== J && wf(g2, J, n, t, true);
                }
              }
            }
            a: {
              h2 = d2 ? ue(d2) : window;
              k2 = h2.nodeName && h2.nodeName.toLowerCase();
              if ("select" === k2 || "input" === k2 && "file" === h2.type) var na = ve;
              else if (me(h2)) if (we) na = Fe;
              else {
                na = De;
                var xa = Ce;
              }
              else (k2 = h2.nodeName) && "input" === k2.toLowerCase() && ("checkbox" === h2.type || "radio" === h2.type) && (na = Ee);
              if (na && (na = na(a, d2))) {
                ne(g2, na, c, e2);
                break a;
              }
              xa && xa(a, h2, d2);
              "focusout" === a && (xa = h2._wrapperState) && xa.controlled && "number" === h2.type && cb(h2, "number", h2.value);
            }
            xa = d2 ? ue(d2) : window;
            switch (a) {
              case "focusin":
                if (me(xa) || "true" === xa.contentEditable) Qe = xa, Re = d2, Se = null;
                break;
              case "focusout":
                Se = Re = Qe = null;
                break;
              case "mousedown":
                Te = true;
                break;
              case "contextmenu":
              case "mouseup":
              case "dragend":
                Te = false;
                Ue(g2, c, e2);
                break;
              case "selectionchange":
                if (Pe) break;
              case "keydown":
              case "keyup":
                Ue(g2, c, e2);
            }
            var $a;
            if (ae) b: {
              switch (a) {
                case "compositionstart":
                  var ba = "onCompositionStart";
                  break b;
                case "compositionend":
                  ba = "onCompositionEnd";
                  break b;
                case "compositionupdate":
                  ba = "onCompositionUpdate";
                  break b;
              }
              ba = void 0;
            }
            else ie ? ge(a, c) && (ba = "onCompositionEnd") : "keydown" === a && 229 === c.keyCode && (ba = "onCompositionStart");
            ba && (de && "ko" !== c.locale && (ie || "onCompositionStart" !== ba ? "onCompositionEnd" === ba && ie && ($a = nd()) : (kd = e2, ld = "value" in kd ? kd.value : kd.textContent, ie = true)), xa = oe(d2, ba), 0 < xa.length && (ba = new Ld(ba, a, null, c, e2), g2.push({ event: ba, listeners: xa }), $a ? ba.data = $a : ($a = he(c), null !== $a && (ba.data = $a))));
            if ($a = ce ? je(a, c) : ke(a, c)) d2 = oe(d2, "onBeforeInput"), 0 < d2.length && (e2 = new Ld("onBeforeInput", "beforeinput", null, c, e2), g2.push({ event: e2, listeners: d2 }), e2.data = $a);
          }
          se(g2, b);
        });
      }
      function tf(a, b, c) {
        return { instance: a, listener: b, currentTarget: c };
      }
      function oe(a, b) {
        for (var c = b + "Capture", d = []; null !== a; ) {
          var e = a, f = e.stateNode;
          5 === e.tag && null !== f && (e = f, f = Kb(a, c), null != f && d.unshift(tf(a, f, e)), f = Kb(a, b), null != f && d.push(tf(a, f, e)));
          a = a.return;
        }
        return d;
      }
      function vf(a) {
        if (null === a) return null;
        do
          a = a.return;
        while (a && 5 !== a.tag);
        return a ? a : null;
      }
      function wf(a, b, c, d, e) {
        for (var f = b._reactName, g = []; null !== c && c !== d; ) {
          var h = c, k = h.alternate, l = h.stateNode;
          if (null !== k && k === d) break;
          5 === h.tag && null !== l && (h = l, e ? (k = Kb(c, f), null != k && g.unshift(tf(c, k, h))) : e || (k = Kb(c, f), null != k && g.push(tf(c, k, h))));
          c = c.return;
        }
        0 !== g.length && a.push({ event: b, listeners: g });
      }
      var xf = /\r\n?/g;
      var yf = /\u0000|\uFFFD/g;
      function zf(a) {
        return ("string" === typeof a ? a : "" + a).replace(xf, "\n").replace(yf, "");
      }
      function Af(a, b, c) {
        b = zf(b);
        if (zf(a) !== b && c) throw Error(p(425));
      }
      function Bf() {
      }
      var Cf = null;
      var Df = null;
      function Ef(a, b) {
        return "textarea" === a || "noscript" === a || "string" === typeof b.children || "number" === typeof b.children || "object" === typeof b.dangerouslySetInnerHTML && null !== b.dangerouslySetInnerHTML && null != b.dangerouslySetInnerHTML.__html;
      }
      var Ff = "function" === typeof setTimeout ? setTimeout : void 0;
      var Gf = "function" === typeof clearTimeout ? clearTimeout : void 0;
      var Hf = "function" === typeof Promise ? Promise : void 0;
      var Jf = "function" === typeof queueMicrotask ? queueMicrotask : "undefined" !== typeof Hf ? function(a) {
        return Hf.resolve(null).then(a).catch(If);
      } : Ff;
      function If(a) {
        setTimeout(function() {
          throw a;
        });
      }
      function Kf(a, b) {
        var c = b, d = 0;
        do {
          var e = c.nextSibling;
          a.removeChild(c);
          if (e && 8 === e.nodeType) if (c = e.data, "/$" === c) {
            if (0 === d) {
              a.removeChild(e);
              bd(b);
              return;
            }
            d--;
          } else "$" !== c && "$?" !== c && "$!" !== c || d++;
          c = e;
        } while (c);
        bd(b);
      }
      function Lf(a) {
        for (; null != a; a = a.nextSibling) {
          var b = a.nodeType;
          if (1 === b || 3 === b) break;
          if (8 === b) {
            b = a.data;
            if ("$" === b || "$!" === b || "$?" === b) break;
            if ("/$" === b) return null;
          }
        }
        return a;
      }
      function Mf(a) {
        a = a.previousSibling;
        for (var b = 0; a; ) {
          if (8 === a.nodeType) {
            var c = a.data;
            if ("$" === c || "$!" === c || "$?" === c) {
              if (0 === b) return a;
              b--;
            } else "/$" === c && b++;
          }
          a = a.previousSibling;
        }
        return null;
      }
      var Nf = Math.random().toString(36).slice(2);
      var Of = "__reactFiber$" + Nf;
      var Pf = "__reactProps$" + Nf;
      var uf = "__reactContainer$" + Nf;
      var of = "__reactEvents$" + Nf;
      var Qf = "__reactListeners$" + Nf;
      var Rf = "__reactHandles$" + Nf;
      function Wc(a) {
        var b = a[Of];
        if (b) return b;
        for (var c = a.parentNode; c; ) {
          if (b = c[uf] || c[Of]) {
            c = b.alternate;
            if (null !== b.child || null !== c && null !== c.child) for (a = Mf(a); null !== a; ) {
              if (c = a[Of]) return c;
              a = Mf(a);
            }
            return b;
          }
          a = c;
          c = a.parentNode;
        }
        return null;
      }
      function Cb(a) {
        a = a[Of] || a[uf];
        return !a || 5 !== a.tag && 6 !== a.tag && 13 !== a.tag && 3 !== a.tag ? null : a;
      }
      function ue(a) {
        if (5 === a.tag || 6 === a.tag) return a.stateNode;
        throw Error(p(33));
      }
      function Db(a) {
        return a[Pf] || null;
      }
      var Sf = [];
      var Tf = -1;
      function Uf(a) {
        return { current: a };
      }
      function E(a) {
        0 > Tf || (a.current = Sf[Tf], Sf[Tf] = null, Tf--);
      }
      function G(a, b) {
        Tf++;
        Sf[Tf] = a.current;
        a.current = b;
      }
      var Vf = {};
      var H = Uf(Vf);
      var Wf = Uf(false);
      var Xf = Vf;
      function Yf(a, b) {
        var c = a.type.contextTypes;
        if (!c) return Vf;
        var d = a.stateNode;
        if (d && d.__reactInternalMemoizedUnmaskedChildContext === b) return d.__reactInternalMemoizedMaskedChildContext;
        var e = {}, f;
        for (f in c) e[f] = b[f];
        d && (a = a.stateNode, a.__reactInternalMemoizedUnmaskedChildContext = b, a.__reactInternalMemoizedMaskedChildContext = e);
        return e;
      }
      function Zf(a) {
        a = a.childContextTypes;
        return null !== a && void 0 !== a;
      }
      function $f() {
        E(Wf);
        E(H);
      }
      function ag(a, b, c) {
        if (H.current !== Vf) throw Error(p(168));
        G(H, b);
        G(Wf, c);
      }
      function bg(a, b, c) {
        var d = a.stateNode;
        b = b.childContextTypes;
        if ("function" !== typeof d.getChildContext) return c;
        d = d.getChildContext();
        for (var e in d) if (!(e in b)) throw Error(p(108, Ra(a) || "Unknown", e));
        return A({}, c, d);
      }
      function cg(a) {
        a = (a = a.stateNode) && a.__reactInternalMemoizedMergedChildContext || Vf;
        Xf = H.current;
        G(H, a);
        G(Wf, Wf.current);
        return true;
      }
      function dg(a, b, c) {
        var d = a.stateNode;
        if (!d) throw Error(p(169));
        c ? (a = bg(a, b, Xf), d.__reactInternalMemoizedMergedChildContext = a, E(Wf), E(H), G(H, a)) : E(Wf);
        G(Wf, c);
      }
      var eg = null;
      var fg = false;
      var gg = false;
      function hg(a) {
        null === eg ? eg = [a] : eg.push(a);
      }
      function ig(a) {
        fg = true;
        hg(a);
      }
      function jg() {
        if (!gg && null !== eg) {
          gg = true;
          var a = 0, b = C;
          try {
            var c = eg;
            for (C = 1; a < c.length; a++) {
              var d = c[a];
              do
                d = d(true);
              while (null !== d);
            }
            eg = null;
            fg = false;
          } catch (e) {
            throw null !== eg && (eg = eg.slice(a + 1)), ac(fc, jg), e;
          } finally {
            C = b, gg = false;
          }
        }
        return null;
      }
      var kg = [];
      var lg = 0;
      var mg = null;
      var ng = 0;
      var og = [];
      var pg = 0;
      var qg = null;
      var rg = 1;
      var sg = "";
      function tg(a, b) {
        kg[lg++] = ng;
        kg[lg++] = mg;
        mg = a;
        ng = b;
      }
      function ug(a, b, c) {
        og[pg++] = rg;
        og[pg++] = sg;
        og[pg++] = qg;
        qg = a;
        var d = rg;
        a = sg;
        var e = 32 - oc(d) - 1;
        d &= ~(1 << e);
        c += 1;
        var f = 32 - oc(b) + e;
        if (30 < f) {
          var g = e - e % 5;
          f = (d & (1 << g) - 1).toString(32);
          d >>= g;
          e -= g;
          rg = 1 << 32 - oc(b) + e | c << e | d;
          sg = f + a;
        } else rg = 1 << f | c << e | d, sg = a;
      }
      function vg(a) {
        null !== a.return && (tg(a, 1), ug(a, 1, 0));
      }
      function wg(a) {
        for (; a === mg; ) mg = kg[--lg], kg[lg] = null, ng = kg[--lg], kg[lg] = null;
        for (; a === qg; ) qg = og[--pg], og[pg] = null, sg = og[--pg], og[pg] = null, rg = og[--pg], og[pg] = null;
      }
      var xg = null;
      var yg = null;
      var I = false;
      var zg = null;
      function Ag(a, b) {
        var c = Bg(5, null, null, 0);
        c.elementType = "DELETED";
        c.stateNode = b;
        c.return = a;
        b = a.deletions;
        null === b ? (a.deletions = [c], a.flags |= 16) : b.push(c);
      }
      function Cg(a, b) {
        switch (a.tag) {
          case 5:
            var c = a.type;
            b = 1 !== b.nodeType || c.toLowerCase() !== b.nodeName.toLowerCase() ? null : b;
            return null !== b ? (a.stateNode = b, xg = a, yg = Lf(b.firstChild), true) : false;
          case 6:
            return b = "" === a.pendingProps || 3 !== b.nodeType ? null : b, null !== b ? (a.stateNode = b, xg = a, yg = null, true) : false;
          case 13:
            return b = 8 !== b.nodeType ? null : b, null !== b ? (c = null !== qg ? { id: rg, overflow: sg } : null, a.memoizedState = { dehydrated: b, treeContext: c, retryLane: 1073741824 }, c = Bg(18, null, null, 0), c.stateNode = b, c.return = a, a.child = c, xg = a, yg = null, true) : false;
          default:
            return false;
        }
      }
      function Dg(a) {
        return 0 !== (a.mode & 1) && 0 === (a.flags & 128);
      }
      function Eg(a) {
        if (I) {
          var b = yg;
          if (b) {
            var c = b;
            if (!Cg(a, b)) {
              if (Dg(a)) throw Error(p(418));
              b = Lf(c.nextSibling);
              var d = xg;
              b && Cg(a, b) ? Ag(d, c) : (a.flags = a.flags & -4097 | 2, I = false, xg = a);
            }
          } else {
            if (Dg(a)) throw Error(p(418));
            a.flags = a.flags & -4097 | 2;
            I = false;
            xg = a;
          }
        }
      }
      function Fg(a) {
        for (a = a.return; null !== a && 5 !== a.tag && 3 !== a.tag && 13 !== a.tag; ) a = a.return;
        xg = a;
      }
      function Gg(a) {
        if (a !== xg) return false;
        if (!I) return Fg(a), I = true, false;
        var b;
        (b = 3 !== a.tag) && !(b = 5 !== a.tag) && (b = a.type, b = "head" !== b && "body" !== b && !Ef(a.type, a.memoizedProps));
        if (b && (b = yg)) {
          if (Dg(a)) throw Hg(), Error(p(418));
          for (; b; ) Ag(a, b), b = Lf(b.nextSibling);
        }
        Fg(a);
        if (13 === a.tag) {
          a = a.memoizedState;
          a = null !== a ? a.dehydrated : null;
          if (!a) throw Error(p(317));
          a: {
            a = a.nextSibling;
            for (b = 0; a; ) {
              if (8 === a.nodeType) {
                var c = a.data;
                if ("/$" === c) {
                  if (0 === b) {
                    yg = Lf(a.nextSibling);
                    break a;
                  }
                  b--;
                } else "$" !== c && "$!" !== c && "$?" !== c || b++;
              }
              a = a.nextSibling;
            }
            yg = null;
          }
        } else yg = xg ? Lf(a.stateNode.nextSibling) : null;
        return true;
      }
      function Hg() {
        for (var a = yg; a; ) a = Lf(a.nextSibling);
      }
      function Ig() {
        yg = xg = null;
        I = false;
      }
      function Jg(a) {
        null === zg ? zg = [a] : zg.push(a);
      }
      var Kg = ua.ReactCurrentBatchConfig;
      function Lg(a, b, c) {
        a = c.ref;
        if (null !== a && "function" !== typeof a && "object" !== typeof a) {
          if (c._owner) {
            c = c._owner;
            if (c) {
              if (1 !== c.tag) throw Error(p(309));
              var d = c.stateNode;
            }
            if (!d) throw Error(p(147, a));
            var e = d, f = "" + a;
            if (null !== b && null !== b.ref && "function" === typeof b.ref && b.ref._stringRef === f) return b.ref;
            b = function(a2) {
              var b2 = e.refs;
              null === a2 ? delete b2[f] : b2[f] = a2;
            };
            b._stringRef = f;
            return b;
          }
          if ("string" !== typeof a) throw Error(p(284));
          if (!c._owner) throw Error(p(290, a));
        }
        return a;
      }
      function Mg(a, b) {
        a = Object.prototype.toString.call(b);
        throw Error(p(31, "[object Object]" === a ? "object with keys {" + Object.keys(b).join(", ") + "}" : a));
      }
      function Ng(a) {
        var b = a._init;
        return b(a._payload);
      }
      function Og(a) {
        function b(b2, c2) {
          if (a) {
            var d2 = b2.deletions;
            null === d2 ? (b2.deletions = [c2], b2.flags |= 16) : d2.push(c2);
          }
        }
        function c(c2, d2) {
          if (!a) return null;
          for (; null !== d2; ) b(c2, d2), d2 = d2.sibling;
          return null;
        }
        function d(a2, b2) {
          for (a2 = /* @__PURE__ */ new Map(); null !== b2; ) null !== b2.key ? a2.set(b2.key, b2) : a2.set(b2.index, b2), b2 = b2.sibling;
          return a2;
        }
        function e(a2, b2) {
          a2 = Pg(a2, b2);
          a2.index = 0;
          a2.sibling = null;
          return a2;
        }
        function f(b2, c2, d2) {
          b2.index = d2;
          if (!a) return b2.flags |= 1048576, c2;
          d2 = b2.alternate;
          if (null !== d2) return d2 = d2.index, d2 < c2 ? (b2.flags |= 2, c2) : d2;
          b2.flags |= 2;
          return c2;
        }
        function g(b2) {
          a && null === b2.alternate && (b2.flags |= 2);
          return b2;
        }
        function h(a2, b2, c2, d2) {
          if (null === b2 || 6 !== b2.tag) return b2 = Qg(c2, a2.mode, d2), b2.return = a2, b2;
          b2 = e(b2, c2);
          b2.return = a2;
          return b2;
        }
        function k(a2, b2, c2, d2) {
          var f2 = c2.type;
          if (f2 === ya) return m(a2, b2, c2.props.children, d2, c2.key);
          if (null !== b2 && (b2.elementType === f2 || "object" === typeof f2 && null !== f2 && f2.$$typeof === Ha && Ng(f2) === b2.type)) return d2 = e(b2, c2.props), d2.ref = Lg(a2, b2, c2), d2.return = a2, d2;
          d2 = Rg(c2.type, c2.key, c2.props, null, a2.mode, d2);
          d2.ref = Lg(a2, b2, c2);
          d2.return = a2;
          return d2;
        }
        function l(a2, b2, c2, d2) {
          if (null === b2 || 4 !== b2.tag || b2.stateNode.containerInfo !== c2.containerInfo || b2.stateNode.implementation !== c2.implementation) return b2 = Sg(c2, a2.mode, d2), b2.return = a2, b2;
          b2 = e(b2, c2.children || []);
          b2.return = a2;
          return b2;
        }
        function m(a2, b2, c2, d2, f2) {
          if (null === b2 || 7 !== b2.tag) return b2 = Tg(c2, a2.mode, d2, f2), b2.return = a2, b2;
          b2 = e(b2, c2);
          b2.return = a2;
          return b2;
        }
        function q(a2, b2, c2) {
          if ("string" === typeof b2 && "" !== b2 || "number" === typeof b2) return b2 = Qg("" + b2, a2.mode, c2), b2.return = a2, b2;
          if ("object" === typeof b2 && null !== b2) {
            switch (b2.$$typeof) {
              case va:
                return c2 = Rg(b2.type, b2.key, b2.props, null, a2.mode, c2), c2.ref = Lg(a2, null, b2), c2.return = a2, c2;
              case wa:
                return b2 = Sg(b2, a2.mode, c2), b2.return = a2, b2;
              case Ha:
                var d2 = b2._init;
                return q(a2, d2(b2._payload), c2);
            }
            if (eb(b2) || Ka(b2)) return b2 = Tg(b2, a2.mode, c2, null), b2.return = a2, b2;
            Mg(a2, b2);
          }
          return null;
        }
        function r(a2, b2, c2, d2) {
          var e2 = null !== b2 ? b2.key : null;
          if ("string" === typeof c2 && "" !== c2 || "number" === typeof c2) return null !== e2 ? null : h(a2, b2, "" + c2, d2);
          if ("object" === typeof c2 && null !== c2) {
            switch (c2.$$typeof) {
              case va:
                return c2.key === e2 ? k(a2, b2, c2, d2) : null;
              case wa:
                return c2.key === e2 ? l(a2, b2, c2, d2) : null;
              case Ha:
                return e2 = c2._init, r(
                  a2,
                  b2,
                  e2(c2._payload),
                  d2
                );
            }
            if (eb(c2) || Ka(c2)) return null !== e2 ? null : m(a2, b2, c2, d2, null);
            Mg(a2, c2);
          }
          return null;
        }
        function y(a2, b2, c2, d2, e2) {
          if ("string" === typeof d2 && "" !== d2 || "number" === typeof d2) return a2 = a2.get(c2) || null, h(b2, a2, "" + d2, e2);
          if ("object" === typeof d2 && null !== d2) {
            switch (d2.$$typeof) {
              case va:
                return a2 = a2.get(null === d2.key ? c2 : d2.key) || null, k(b2, a2, d2, e2);
              case wa:
                return a2 = a2.get(null === d2.key ? c2 : d2.key) || null, l(b2, a2, d2, e2);
              case Ha:
                var f2 = d2._init;
                return y(a2, b2, c2, f2(d2._payload), e2);
            }
            if (eb(d2) || Ka(d2)) return a2 = a2.get(c2) || null, m(b2, a2, d2, e2, null);
            Mg(b2, d2);
          }
          return null;
        }
        function n(e2, g2, h2, k2) {
          for (var l2 = null, m2 = null, u = g2, w = g2 = 0, x = null; null !== u && w < h2.length; w++) {
            u.index > w ? (x = u, u = null) : x = u.sibling;
            var n2 = r(e2, u, h2[w], k2);
            if (null === n2) {
              null === u && (u = x);
              break;
            }
            a && u && null === n2.alternate && b(e2, u);
            g2 = f(n2, g2, w);
            null === m2 ? l2 = n2 : m2.sibling = n2;
            m2 = n2;
            u = x;
          }
          if (w === h2.length) return c(e2, u), I && tg(e2, w), l2;
          if (null === u) {
            for (; w < h2.length; w++) u = q(e2, h2[w], k2), null !== u && (g2 = f(u, g2, w), null === m2 ? l2 = u : m2.sibling = u, m2 = u);
            I && tg(e2, w);
            return l2;
          }
          for (u = d(e2, u); w < h2.length; w++) x = y(u, e2, w, h2[w], k2), null !== x && (a && null !== x.alternate && u.delete(null === x.key ? w : x.key), g2 = f(x, g2, w), null === m2 ? l2 = x : m2.sibling = x, m2 = x);
          a && u.forEach(function(a2) {
            return b(e2, a2);
          });
          I && tg(e2, w);
          return l2;
        }
        function t(e2, g2, h2, k2) {
          var l2 = Ka(h2);
          if ("function" !== typeof l2) throw Error(p(150));
          h2 = l2.call(h2);
          if (null == h2) throw Error(p(151));
          for (var u = l2 = null, m2 = g2, w = g2 = 0, x = null, n2 = h2.next(); null !== m2 && !n2.done; w++, n2 = h2.next()) {
            m2.index > w ? (x = m2, m2 = null) : x = m2.sibling;
            var t2 = r(e2, m2, n2.value, k2);
            if (null === t2) {
              null === m2 && (m2 = x);
              break;
            }
            a && m2 && null === t2.alternate && b(e2, m2);
            g2 = f(t2, g2, w);
            null === u ? l2 = t2 : u.sibling = t2;
            u = t2;
            m2 = x;
          }
          if (n2.done) return c(
            e2,
            m2
          ), I && tg(e2, w), l2;
          if (null === m2) {
            for (; !n2.done; w++, n2 = h2.next()) n2 = q(e2, n2.value, k2), null !== n2 && (g2 = f(n2, g2, w), null === u ? l2 = n2 : u.sibling = n2, u = n2);
            I && tg(e2, w);
            return l2;
          }
          for (m2 = d(e2, m2); !n2.done; w++, n2 = h2.next()) n2 = y(m2, e2, w, n2.value, k2), null !== n2 && (a && null !== n2.alternate && m2.delete(null === n2.key ? w : n2.key), g2 = f(n2, g2, w), null === u ? l2 = n2 : u.sibling = n2, u = n2);
          a && m2.forEach(function(a2) {
            return b(e2, a2);
          });
          I && tg(e2, w);
          return l2;
        }
        function J(a2, d2, f2, h2) {
          "object" === typeof f2 && null !== f2 && f2.type === ya && null === f2.key && (f2 = f2.props.children);
          if ("object" === typeof f2 && null !== f2) {
            switch (f2.$$typeof) {
              case va:
                a: {
                  for (var k2 = f2.key, l2 = d2; null !== l2; ) {
                    if (l2.key === k2) {
                      k2 = f2.type;
                      if (k2 === ya) {
                        if (7 === l2.tag) {
                          c(a2, l2.sibling);
                          d2 = e(l2, f2.props.children);
                          d2.return = a2;
                          a2 = d2;
                          break a;
                        }
                      } else if (l2.elementType === k2 || "object" === typeof k2 && null !== k2 && k2.$$typeof === Ha && Ng(k2) === l2.type) {
                        c(a2, l2.sibling);
                        d2 = e(l2, f2.props);
                        d2.ref = Lg(a2, l2, f2);
                        d2.return = a2;
                        a2 = d2;
                        break a;
                      }
                      c(a2, l2);
                      break;
                    } else b(a2, l2);
                    l2 = l2.sibling;
                  }
                  f2.type === ya ? (d2 = Tg(f2.props.children, a2.mode, h2, f2.key), d2.return = a2, a2 = d2) : (h2 = Rg(f2.type, f2.key, f2.props, null, a2.mode, h2), h2.ref = Lg(a2, d2, f2), h2.return = a2, a2 = h2);
                }
                return g(a2);
              case wa:
                a: {
                  for (l2 = f2.key; null !== d2; ) {
                    if (d2.key === l2) if (4 === d2.tag && d2.stateNode.containerInfo === f2.containerInfo && d2.stateNode.implementation === f2.implementation) {
                      c(a2, d2.sibling);
                      d2 = e(d2, f2.children || []);
                      d2.return = a2;
                      a2 = d2;
                      break a;
                    } else {
                      c(a2, d2);
                      break;
                    }
                    else b(a2, d2);
                    d2 = d2.sibling;
                  }
                  d2 = Sg(f2, a2.mode, h2);
                  d2.return = a2;
                  a2 = d2;
                }
                return g(a2);
              case Ha:
                return l2 = f2._init, J(a2, d2, l2(f2._payload), h2);
            }
            if (eb(f2)) return n(a2, d2, f2, h2);
            if (Ka(f2)) return t(a2, d2, f2, h2);
            Mg(a2, f2);
          }
          return "string" === typeof f2 && "" !== f2 || "number" === typeof f2 ? (f2 = "" + f2, null !== d2 && 6 === d2.tag ? (c(a2, d2.sibling), d2 = e(d2, f2), d2.return = a2, a2 = d2) : (c(a2, d2), d2 = Qg(f2, a2.mode, h2), d2.return = a2, a2 = d2), g(a2)) : c(a2, d2);
        }
        return J;
      }
      var Ug = Og(true);
      var Vg = Og(false);
      var Wg = Uf(null);
      var Xg = null;
      var Yg = null;
      var Zg = null;
      function $g() {
        Zg = Yg = Xg = null;
      }
      function ah(a) {
        var b = Wg.current;
        E(Wg);
        a._currentValue = b;
      }
      function bh(a, b, c) {
        for (; null !== a; ) {
          var d = a.alternate;
          (a.childLanes & b) !== b ? (a.childLanes |= b, null !== d && (d.childLanes |= b)) : null !== d && (d.childLanes & b) !== b && (d.childLanes |= b);
          if (a === c) break;
          a = a.return;
        }
      }
      function ch(a, b) {
        Xg = a;
        Zg = Yg = null;
        a = a.dependencies;
        null !== a && null !== a.firstContext && (0 !== (a.lanes & b) && (dh = true), a.firstContext = null);
      }
      function eh(a) {
        var b = a._currentValue;
        if (Zg !== a) if (a = { context: a, memoizedValue: b, next: null }, null === Yg) {
          if (null === Xg) throw Error(p(308));
          Yg = a;
          Xg.dependencies = { lanes: 0, firstContext: a };
        } else Yg = Yg.next = a;
        return b;
      }
      var fh = null;
      function gh(a) {
        null === fh ? fh = [a] : fh.push(a);
      }
      function hh(a, b, c, d) {
        var e = b.interleaved;
        null === e ? (c.next = c, gh(b)) : (c.next = e.next, e.next = c);
        b.interleaved = c;
        return ih(a, d);
      }
      function ih(a, b) {
        a.lanes |= b;
        var c = a.alternate;
        null !== c && (c.lanes |= b);
        c = a;
        for (a = a.return; null !== a; ) a.childLanes |= b, c = a.alternate, null !== c && (c.childLanes |= b), c = a, a = a.return;
        return 3 === c.tag ? c.stateNode : null;
      }
      var jh = false;
      function kh(a) {
        a.updateQueue = { baseState: a.memoizedState, firstBaseUpdate: null, lastBaseUpdate: null, shared: { pending: null, interleaved: null, lanes: 0 }, effects: null };
      }
      function lh(a, b) {
        a = a.updateQueue;
        b.updateQueue === a && (b.updateQueue = { baseState: a.baseState, firstBaseUpdate: a.firstBaseUpdate, lastBaseUpdate: a.lastBaseUpdate, shared: a.shared, effects: a.effects });
      }
      function mh(a, b) {
        return { eventTime: a, lane: b, tag: 0, payload: null, callback: null, next: null };
      }
      function nh(a, b, c) {
        var d = a.updateQueue;
        if (null === d) return null;
        d = d.shared;
        if (0 !== (K & 2)) {
          var e = d.pending;
          null === e ? b.next = b : (b.next = e.next, e.next = b);
          d.pending = b;
          return ih(a, c);
        }
        e = d.interleaved;
        null === e ? (b.next = b, gh(d)) : (b.next = e.next, e.next = b);
        d.interleaved = b;
        return ih(a, c);
      }
      function oh(a, b, c) {
        b = b.updateQueue;
        if (null !== b && (b = b.shared, 0 !== (c & 4194240))) {
          var d = b.lanes;
          d &= a.pendingLanes;
          c |= d;
          b.lanes = c;
          Cc(a, c);
        }
      }
      function ph(a, b) {
        var c = a.updateQueue, d = a.alternate;
        if (null !== d && (d = d.updateQueue, c === d)) {
          var e = null, f = null;
          c = c.firstBaseUpdate;
          if (null !== c) {
            do {
              var g = { eventTime: c.eventTime, lane: c.lane, tag: c.tag, payload: c.payload, callback: c.callback, next: null };
              null === f ? e = f = g : f = f.next = g;
              c = c.next;
            } while (null !== c);
            null === f ? e = f = b : f = f.next = b;
          } else e = f = b;
          c = { baseState: d.baseState, firstBaseUpdate: e, lastBaseUpdate: f, shared: d.shared, effects: d.effects };
          a.updateQueue = c;
          return;
        }
        a = c.lastBaseUpdate;
        null === a ? c.firstBaseUpdate = b : a.next = b;
        c.lastBaseUpdate = b;
      }
      function qh(a, b, c, d) {
        var e = a.updateQueue;
        jh = false;
        var f = e.firstBaseUpdate, g = e.lastBaseUpdate, h = e.shared.pending;
        if (null !== h) {
          e.shared.pending = null;
          var k = h, l = k.next;
          k.next = null;
          null === g ? f = l : g.next = l;
          g = k;
          var m = a.alternate;
          null !== m && (m = m.updateQueue, h = m.lastBaseUpdate, h !== g && (null === h ? m.firstBaseUpdate = l : h.next = l, m.lastBaseUpdate = k));
        }
        if (null !== f) {
          var q = e.baseState;
          g = 0;
          m = l = k = null;
          h = f;
          do {
            var r = h.lane, y = h.eventTime;
            if ((d & r) === r) {
              null !== m && (m = m.next = {
                eventTime: y,
                lane: 0,
                tag: h.tag,
                payload: h.payload,
                callback: h.callback,
                next: null
              });
              a: {
                var n = a, t = h;
                r = b;
                y = c;
                switch (t.tag) {
                  case 1:
                    n = t.payload;
                    if ("function" === typeof n) {
                      q = n.call(y, q, r);
                      break a;
                    }
                    q = n;
                    break a;
                  case 3:
                    n.flags = n.flags & -65537 | 128;
                  case 0:
                    n = t.payload;
                    r = "function" === typeof n ? n.call(y, q, r) : n;
                    if (null === r || void 0 === r) break a;
                    q = A({}, q, r);
                    break a;
                  case 2:
                    jh = true;
                }
              }
              null !== h.callback && 0 !== h.lane && (a.flags |= 64, r = e.effects, null === r ? e.effects = [h] : r.push(h));
            } else y = { eventTime: y, lane: r, tag: h.tag, payload: h.payload, callback: h.callback, next: null }, null === m ? (l = m = y, k = q) : m = m.next = y, g |= r;
            h = h.next;
            if (null === h) if (h = e.shared.pending, null === h) break;
            else r = h, h = r.next, r.next = null, e.lastBaseUpdate = r, e.shared.pending = null;
          } while (1);
          null === m && (k = q);
          e.baseState = k;
          e.firstBaseUpdate = l;
          e.lastBaseUpdate = m;
          b = e.shared.interleaved;
          if (null !== b) {
            e = b;
            do
              g |= e.lane, e = e.next;
            while (e !== b);
          } else null === f && (e.shared.lanes = 0);
          rh |= g;
          a.lanes = g;
          a.memoizedState = q;
        }
      }
      function sh(a, b, c) {
        a = b.effects;
        b.effects = null;
        if (null !== a) for (b = 0; b < a.length; b++) {
          var d = a[b], e = d.callback;
          if (null !== e) {
            d.callback = null;
            d = c;
            if ("function" !== typeof e) throw Error(p(191, e));
            e.call(d);
          }
        }
      }
      var th = {};
      var uh = Uf(th);
      var vh = Uf(th);
      var wh = Uf(th);
      function xh(a) {
        if (a === th) throw Error(p(174));
        return a;
      }
      function yh(a, b) {
        G(wh, b);
        G(vh, a);
        G(uh, th);
        a = b.nodeType;
        switch (a) {
          case 9:
          case 11:
            b = (b = b.documentElement) ? b.namespaceURI : lb(null, "");
            break;
          default:
            a = 8 === a ? b.parentNode : b, b = a.namespaceURI || null, a = a.tagName, b = lb(b, a);
        }
        E(uh);
        G(uh, b);
      }
      function zh() {
        E(uh);
        E(vh);
        E(wh);
      }
      function Ah(a) {
        xh(wh.current);
        var b = xh(uh.current);
        var c = lb(b, a.type);
        b !== c && (G(vh, a), G(uh, c));
      }
      function Bh(a) {
        vh.current === a && (E(uh), E(vh));
      }
      var L = Uf(0);
      function Ch(a) {
        for (var b = a; null !== b; ) {
          if (13 === b.tag) {
            var c = b.memoizedState;
            if (null !== c && (c = c.dehydrated, null === c || "$?" === c.data || "$!" === c.data)) return b;
          } else if (19 === b.tag && void 0 !== b.memoizedProps.revealOrder) {
            if (0 !== (b.flags & 128)) return b;
          } else if (null !== b.child) {
            b.child.return = b;
            b = b.child;
            continue;
          }
          if (b === a) break;
          for (; null === b.sibling; ) {
            if (null === b.return || b.return === a) return null;
            b = b.return;
          }
          b.sibling.return = b.return;
          b = b.sibling;
        }
        return null;
      }
      var Dh = [];
      function Eh() {
        for (var a = 0; a < Dh.length; a++) Dh[a]._workInProgressVersionPrimary = null;
        Dh.length = 0;
      }
      var Fh = ua.ReactCurrentDispatcher;
      var Gh = ua.ReactCurrentBatchConfig;
      var Hh = 0;
      var M = null;
      var N = null;
      var O = null;
      var Ih = false;
      var Jh = false;
      var Kh = 0;
      var Lh = 0;
      function P() {
        throw Error(p(321));
      }
      function Mh(a, b) {
        if (null === b) return false;
        for (var c = 0; c < b.length && c < a.length; c++) if (!He(a[c], b[c])) return false;
        return true;
      }
      function Nh(a, b, c, d, e, f) {
        Hh = f;
        M = b;
        b.memoizedState = null;
        b.updateQueue = null;
        b.lanes = 0;
        Fh.current = null === a || null === a.memoizedState ? Oh : Ph;
        a = c(d, e);
        if (Jh) {
          f = 0;
          do {
            Jh = false;
            Kh = 0;
            if (25 <= f) throw Error(p(301));
            f += 1;
            O = N = null;
            b.updateQueue = null;
            Fh.current = Qh;
            a = c(d, e);
          } while (Jh);
        }
        Fh.current = Rh;
        b = null !== N && null !== N.next;
        Hh = 0;
        O = N = M = null;
        Ih = false;
        if (b) throw Error(p(300));
        return a;
      }
      function Sh() {
        var a = 0 !== Kh;
        Kh = 0;
        return a;
      }
      function Th() {
        var a = { memoizedState: null, baseState: null, baseQueue: null, queue: null, next: null };
        null === O ? M.memoizedState = O = a : O = O.next = a;
        return O;
      }
      function Uh() {
        if (null === N) {
          var a = M.alternate;
          a = null !== a ? a.memoizedState : null;
        } else a = N.next;
        var b = null === O ? M.memoizedState : O.next;
        if (null !== b) O = b, N = a;
        else {
          if (null === a) throw Error(p(310));
          N = a;
          a = { memoizedState: N.memoizedState, baseState: N.baseState, baseQueue: N.baseQueue, queue: N.queue, next: null };
          null === O ? M.memoizedState = O = a : O = O.next = a;
        }
        return O;
      }
      function Vh(a, b) {
        return "function" === typeof b ? b(a) : b;
      }
      function Wh(a) {
        var b = Uh(), c = b.queue;
        if (null === c) throw Error(p(311));
        c.lastRenderedReducer = a;
        var d = N, e = d.baseQueue, f = c.pending;
        if (null !== f) {
          if (null !== e) {
            var g = e.next;
            e.next = f.next;
            f.next = g;
          }
          d.baseQueue = e = f;
          c.pending = null;
        }
        if (null !== e) {
          f = e.next;
          d = d.baseState;
          var h = g = null, k = null, l = f;
          do {
            var m = l.lane;
            if ((Hh & m) === m) null !== k && (k = k.next = { lane: 0, action: l.action, hasEagerState: l.hasEagerState, eagerState: l.eagerState, next: null }), d = l.hasEagerState ? l.eagerState : a(d, l.action);
            else {
              var q = {
                lane: m,
                action: l.action,
                hasEagerState: l.hasEagerState,
                eagerState: l.eagerState,
                next: null
              };
              null === k ? (h = k = q, g = d) : k = k.next = q;
              M.lanes |= m;
              rh |= m;
            }
            l = l.next;
          } while (null !== l && l !== f);
          null === k ? g = d : k.next = h;
          He(d, b.memoizedState) || (dh = true);
          b.memoizedState = d;
          b.baseState = g;
          b.baseQueue = k;
          c.lastRenderedState = d;
        }
        a = c.interleaved;
        if (null !== a) {
          e = a;
          do
            f = e.lane, M.lanes |= f, rh |= f, e = e.next;
          while (e !== a);
        } else null === e && (c.lanes = 0);
        return [b.memoizedState, c.dispatch];
      }
      function Xh(a) {
        var b = Uh(), c = b.queue;
        if (null === c) throw Error(p(311));
        c.lastRenderedReducer = a;
        var d = c.dispatch, e = c.pending, f = b.memoizedState;
        if (null !== e) {
          c.pending = null;
          var g = e = e.next;
          do
            f = a(f, g.action), g = g.next;
          while (g !== e);
          He(f, b.memoizedState) || (dh = true);
          b.memoizedState = f;
          null === b.baseQueue && (b.baseState = f);
          c.lastRenderedState = f;
        }
        return [f, d];
      }
      function Yh() {
      }
      function Zh(a, b) {
        var c = M, d = Uh(), e = b(), f = !He(d.memoizedState, e);
        f && (d.memoizedState = e, dh = true);
        d = d.queue;
        $h(ai.bind(null, c, d, a), [a]);
        if (d.getSnapshot !== b || f || null !== O && O.memoizedState.tag & 1) {
          c.flags |= 2048;
          bi(9, ci.bind(null, c, d, e, b), void 0, null);
          if (null === Q) throw Error(p(349));
          0 !== (Hh & 30) || di(c, b, e);
        }
        return e;
      }
      function di(a, b, c) {
        a.flags |= 16384;
        a = { getSnapshot: b, value: c };
        b = M.updateQueue;
        null === b ? (b = { lastEffect: null, stores: null }, M.updateQueue = b, b.stores = [a]) : (c = b.stores, null === c ? b.stores = [a] : c.push(a));
      }
      function ci(a, b, c, d) {
        b.value = c;
        b.getSnapshot = d;
        ei(b) && fi(a);
      }
      function ai(a, b, c) {
        return c(function() {
          ei(b) && fi(a);
        });
      }
      function ei(a) {
        var b = a.getSnapshot;
        a = a.value;
        try {
          var c = b();
          return !He(a, c);
        } catch (d) {
          return true;
        }
      }
      function fi(a) {
        var b = ih(a, 1);
        null !== b && gi(b, a, 1, -1);
      }
      function hi(a) {
        var b = Th();
        "function" === typeof a && (a = a());
        b.memoizedState = b.baseState = a;
        a = { pending: null, interleaved: null, lanes: 0, dispatch: null, lastRenderedReducer: Vh, lastRenderedState: a };
        b.queue = a;
        a = a.dispatch = ii.bind(null, M, a);
        return [b.memoizedState, a];
      }
      function bi(a, b, c, d) {
        a = { tag: a, create: b, destroy: c, deps: d, next: null };
        b = M.updateQueue;
        null === b ? (b = { lastEffect: null, stores: null }, M.updateQueue = b, b.lastEffect = a.next = a) : (c = b.lastEffect, null === c ? b.lastEffect = a.next = a : (d = c.next, c.next = a, a.next = d, b.lastEffect = a));
        return a;
      }
      function ji() {
        return Uh().memoizedState;
      }
      function ki(a, b, c, d) {
        var e = Th();
        M.flags |= a;
        e.memoizedState = bi(1 | b, c, void 0, void 0 === d ? null : d);
      }
      function li(a, b, c, d) {
        var e = Uh();
        d = void 0 === d ? null : d;
        var f = void 0;
        if (null !== N) {
          var g = N.memoizedState;
          f = g.destroy;
          if (null !== d && Mh(d, g.deps)) {
            e.memoizedState = bi(b, c, f, d);
            return;
          }
        }
        M.flags |= a;
        e.memoizedState = bi(1 | b, c, f, d);
      }
      function mi(a, b) {
        return ki(8390656, 8, a, b);
      }
      function $h(a, b) {
        return li(2048, 8, a, b);
      }
      function ni(a, b) {
        return li(4, 2, a, b);
      }
      function oi(a, b) {
        return li(4, 4, a, b);
      }
      function pi(a, b) {
        if ("function" === typeof b) return a = a(), b(a), function() {
          b(null);
        };
        if (null !== b && void 0 !== b) return a = a(), b.current = a, function() {
          b.current = null;
        };
      }
      function qi(a, b, c) {
        c = null !== c && void 0 !== c ? c.concat([a]) : null;
        return li(4, 4, pi.bind(null, b, a), c);
      }
      function ri() {
      }
      function si(a, b) {
        var c = Uh();
        b = void 0 === b ? null : b;
        var d = c.memoizedState;
        if (null !== d && null !== b && Mh(b, d[1])) return d[0];
        c.memoizedState = [a, b];
        return a;
      }
      function ti(a, b) {
        var c = Uh();
        b = void 0 === b ? null : b;
        var d = c.memoizedState;
        if (null !== d && null !== b && Mh(b, d[1])) return d[0];
        a = a();
        c.memoizedState = [a, b];
        return a;
      }
      function ui(a, b, c) {
        if (0 === (Hh & 21)) return a.baseState && (a.baseState = false, dh = true), a.memoizedState = c;
        He(c, b) || (c = yc(), M.lanes |= c, rh |= c, a.baseState = true);
        return b;
      }
      function vi(a, b) {
        var c = C;
        C = 0 !== c && 4 > c ? c : 4;
        a(true);
        var d = Gh.transition;
        Gh.transition = {};
        try {
          a(false), b();
        } finally {
          C = c, Gh.transition = d;
        }
      }
      function wi() {
        return Uh().memoizedState;
      }
      function xi(a, b, c) {
        var d = yi(a);
        c = { lane: d, action: c, hasEagerState: false, eagerState: null, next: null };
        if (zi(a)) Ai(b, c);
        else if (c = hh(a, b, c, d), null !== c) {
          var e = R();
          gi(c, a, d, e);
          Bi(c, b, d);
        }
      }
      function ii(a, b, c) {
        var d = yi(a), e = { lane: d, action: c, hasEagerState: false, eagerState: null, next: null };
        if (zi(a)) Ai(b, e);
        else {
          var f = a.alternate;
          if (0 === a.lanes && (null === f || 0 === f.lanes) && (f = b.lastRenderedReducer, null !== f)) try {
            var g = b.lastRenderedState, h = f(g, c);
            e.hasEagerState = true;
            e.eagerState = h;
            if (He(h, g)) {
              var k = b.interleaved;
              null === k ? (e.next = e, gh(b)) : (e.next = k.next, k.next = e);
              b.interleaved = e;
              return;
            }
          } catch (l) {
          } finally {
          }
          c = hh(a, b, e, d);
          null !== c && (e = R(), gi(c, a, d, e), Bi(c, b, d));
        }
      }
      function zi(a) {
        var b = a.alternate;
        return a === M || null !== b && b === M;
      }
      function Ai(a, b) {
        Jh = Ih = true;
        var c = a.pending;
        null === c ? b.next = b : (b.next = c.next, c.next = b);
        a.pending = b;
      }
      function Bi(a, b, c) {
        if (0 !== (c & 4194240)) {
          var d = b.lanes;
          d &= a.pendingLanes;
          c |= d;
          b.lanes = c;
          Cc(a, c);
        }
      }
      var Rh = { readContext: eh, useCallback: P, useContext: P, useEffect: P, useImperativeHandle: P, useInsertionEffect: P, useLayoutEffect: P, useMemo: P, useReducer: P, useRef: P, useState: P, useDebugValue: P, useDeferredValue: P, useTransition: P, useMutableSource: P, useSyncExternalStore: P, useId: P, unstable_isNewReconciler: false };
      var Oh = { readContext: eh, useCallback: function(a, b) {
        Th().memoizedState = [a, void 0 === b ? null : b];
        return a;
      }, useContext: eh, useEffect: mi, useImperativeHandle: function(a, b, c) {
        c = null !== c && void 0 !== c ? c.concat([a]) : null;
        return ki(
          4194308,
          4,
          pi.bind(null, b, a),
          c
        );
      }, useLayoutEffect: function(a, b) {
        return ki(4194308, 4, a, b);
      }, useInsertionEffect: function(a, b) {
        return ki(4, 2, a, b);
      }, useMemo: function(a, b) {
        var c = Th();
        b = void 0 === b ? null : b;
        a = a();
        c.memoizedState = [a, b];
        return a;
      }, useReducer: function(a, b, c) {
        var d = Th();
        b = void 0 !== c ? c(b) : b;
        d.memoizedState = d.baseState = b;
        a = { pending: null, interleaved: null, lanes: 0, dispatch: null, lastRenderedReducer: a, lastRenderedState: b };
        d.queue = a;
        a = a.dispatch = xi.bind(null, M, a);
        return [d.memoizedState, a];
      }, useRef: function(a) {
        var b = Th();
        a = { current: a };
        return b.memoizedState = a;
      }, useState: hi, useDebugValue: ri, useDeferredValue: function(a) {
        return Th().memoizedState = a;
      }, useTransition: function() {
        var a = hi(false), b = a[0];
        a = vi.bind(null, a[1]);
        Th().memoizedState = a;
        return [b, a];
      }, useMutableSource: function() {
      }, useSyncExternalStore: function(a, b, c) {
        var d = M, e = Th();
        if (I) {
          if (void 0 === c) throw Error(p(407));
          c = c();
        } else {
          c = b();
          if (null === Q) throw Error(p(349));
          0 !== (Hh & 30) || di(d, b, c);
        }
        e.memoizedState = c;
        var f = { value: c, getSnapshot: b };
        e.queue = f;
        mi(ai.bind(
          null,
          d,
          f,
          a
        ), [a]);
        d.flags |= 2048;
        bi(9, ci.bind(null, d, f, c, b), void 0, null);
        return c;
      }, useId: function() {
        var a = Th(), b = Q.identifierPrefix;
        if (I) {
          var c = sg;
          var d = rg;
          c = (d & ~(1 << 32 - oc(d) - 1)).toString(32) + c;
          b = ":" + b + "R" + c;
          c = Kh++;
          0 < c && (b += "H" + c.toString(32));
          b += ":";
        } else c = Lh++, b = ":" + b + "r" + c.toString(32) + ":";
        return a.memoizedState = b;
      }, unstable_isNewReconciler: false };
      var Ph = {
        readContext: eh,
        useCallback: si,
        useContext: eh,
        useEffect: $h,
        useImperativeHandle: qi,
        useInsertionEffect: ni,
        useLayoutEffect: oi,
        useMemo: ti,
        useReducer: Wh,
        useRef: ji,
        useState: function() {
          return Wh(Vh);
        },
        useDebugValue: ri,
        useDeferredValue: function(a) {
          var b = Uh();
          return ui(b, N.memoizedState, a);
        },
        useTransition: function() {
          var a = Wh(Vh)[0], b = Uh().memoizedState;
          return [a, b];
        },
        useMutableSource: Yh,
        useSyncExternalStore: Zh,
        useId: wi,
        unstable_isNewReconciler: false
      };
      var Qh = { readContext: eh, useCallback: si, useContext: eh, useEffect: $h, useImperativeHandle: qi, useInsertionEffect: ni, useLayoutEffect: oi, useMemo: ti, useReducer: Xh, useRef: ji, useState: function() {
        return Xh(Vh);
      }, useDebugValue: ri, useDeferredValue: function(a) {
        var b = Uh();
        return null === N ? b.memoizedState = a : ui(b, N.memoizedState, a);
      }, useTransition: function() {
        var a = Xh(Vh)[0], b = Uh().memoizedState;
        return [a, b];
      }, useMutableSource: Yh, useSyncExternalStore: Zh, useId: wi, unstable_isNewReconciler: false };
      function Ci(a, b) {
        if (a && a.defaultProps) {
          b = A({}, b);
          a = a.defaultProps;
          for (var c in a) void 0 === b[c] && (b[c] = a[c]);
          return b;
        }
        return b;
      }
      function Di(a, b, c, d) {
        b = a.memoizedState;
        c = c(d, b);
        c = null === c || void 0 === c ? b : A({}, b, c);
        a.memoizedState = c;
        0 === a.lanes && (a.updateQueue.baseState = c);
      }
      var Ei = { isMounted: function(a) {
        return (a = a._reactInternals) ? Vb(a) === a : false;
      }, enqueueSetState: function(a, b, c) {
        a = a._reactInternals;
        var d = R(), e = yi(a), f = mh(d, e);
        f.payload = b;
        void 0 !== c && null !== c && (f.callback = c);
        b = nh(a, f, e);
        null !== b && (gi(b, a, e, d), oh(b, a, e));
      }, enqueueReplaceState: function(a, b, c) {
        a = a._reactInternals;
        var d = R(), e = yi(a), f = mh(d, e);
        f.tag = 1;
        f.payload = b;
        void 0 !== c && null !== c && (f.callback = c);
        b = nh(a, f, e);
        null !== b && (gi(b, a, e, d), oh(b, a, e));
      }, enqueueForceUpdate: function(a, b) {
        a = a._reactInternals;
        var c = R(), d = yi(a), e = mh(c, d);
        e.tag = 2;
        void 0 !== b && null !== b && (e.callback = b);
        b = nh(a, e, d);
        null !== b && (gi(b, a, d, c), oh(b, a, d));
      } };
      function Fi(a, b, c, d, e, f, g) {
        a = a.stateNode;
        return "function" === typeof a.shouldComponentUpdate ? a.shouldComponentUpdate(d, f, g) : b.prototype && b.prototype.isPureReactComponent ? !Ie(c, d) || !Ie(e, f) : true;
      }
      function Gi(a, b, c) {
        var d = false, e = Vf;
        var f = b.contextType;
        "object" === typeof f && null !== f ? f = eh(f) : (e = Zf(b) ? Xf : H.current, d = b.contextTypes, f = (d = null !== d && void 0 !== d) ? Yf(a, e) : Vf);
        b = new b(c, f);
        a.memoizedState = null !== b.state && void 0 !== b.state ? b.state : null;
        b.updater = Ei;
        a.stateNode = b;
        b._reactInternals = a;
        d && (a = a.stateNode, a.__reactInternalMemoizedUnmaskedChildContext = e, a.__reactInternalMemoizedMaskedChildContext = f);
        return b;
      }
      function Hi(a, b, c, d) {
        a = b.state;
        "function" === typeof b.componentWillReceiveProps && b.componentWillReceiveProps(c, d);
        "function" === typeof b.UNSAFE_componentWillReceiveProps && b.UNSAFE_componentWillReceiveProps(c, d);
        b.state !== a && Ei.enqueueReplaceState(b, b.state, null);
      }
      function Ii(a, b, c, d) {
        var e = a.stateNode;
        e.props = c;
        e.state = a.memoizedState;
        e.refs = {};
        kh(a);
        var f = b.contextType;
        "object" === typeof f && null !== f ? e.context = eh(f) : (f = Zf(b) ? Xf : H.current, e.context = Yf(a, f));
        e.state = a.memoizedState;
        f = b.getDerivedStateFromProps;
        "function" === typeof f && (Di(a, b, f, c), e.state = a.memoizedState);
        "function" === typeof b.getDerivedStateFromProps || "function" === typeof e.getSnapshotBeforeUpdate || "function" !== typeof e.UNSAFE_componentWillMount && "function" !== typeof e.componentWillMount || (b = e.state, "function" === typeof e.componentWillMount && e.componentWillMount(), "function" === typeof e.UNSAFE_componentWillMount && e.UNSAFE_componentWillMount(), b !== e.state && Ei.enqueueReplaceState(e, e.state, null), qh(a, c, e, d), e.state = a.memoizedState);
        "function" === typeof e.componentDidMount && (a.flags |= 4194308);
      }
      function Ji(a, b) {
        try {
          var c = "", d = b;
          do
            c += Pa(d), d = d.return;
          while (d);
          var e = c;
        } catch (f) {
          e = "\nError generating stack: " + f.message + "\n" + f.stack;
        }
        return { value: a, source: b, stack: e, digest: null };
      }
      function Ki(a, b, c) {
        return { value: a, source: null, stack: null != c ? c : null, digest: null != b ? b : null };
      }
      function Li(a, b) {
        try {
          console.error(b.value);
        } catch (c) {
          setTimeout(function() {
            throw c;
          });
        }
      }
      var Mi = "function" === typeof WeakMap ? WeakMap : Map;
      function Ni(a, b, c) {
        c = mh(-1, c);
        c.tag = 3;
        c.payload = { element: null };
        var d = b.value;
        c.callback = function() {
          Oi || (Oi = true, Pi = d);
          Li(a, b);
        };
        return c;
      }
      function Qi(a, b, c) {
        c = mh(-1, c);
        c.tag = 3;
        var d = a.type.getDerivedStateFromError;
        if ("function" === typeof d) {
          var e = b.value;
          c.payload = function() {
            return d(e);
          };
          c.callback = function() {
            Li(a, b);
          };
        }
        var f = a.stateNode;
        null !== f && "function" === typeof f.componentDidCatch && (c.callback = function() {
          Li(a, b);
          "function" !== typeof d && (null === Ri ? Ri = /* @__PURE__ */ new Set([this]) : Ri.add(this));
          var c2 = b.stack;
          this.componentDidCatch(b.value, { componentStack: null !== c2 ? c2 : "" });
        });
        return c;
      }
      function Si(a, b, c) {
        var d = a.pingCache;
        if (null === d) {
          d = a.pingCache = new Mi();
          var e = /* @__PURE__ */ new Set();
          d.set(b, e);
        } else e = d.get(b), void 0 === e && (e = /* @__PURE__ */ new Set(), d.set(b, e));
        e.has(c) || (e.add(c), a = Ti.bind(null, a, b, c), b.then(a, a));
      }
      function Ui(a) {
        do {
          var b;
          if (b = 13 === a.tag) b = a.memoizedState, b = null !== b ? null !== b.dehydrated ? true : false : true;
          if (b) return a;
          a = a.return;
        } while (null !== a);
        return null;
      }
      function Vi(a, b, c, d, e) {
        if (0 === (a.mode & 1)) return a === b ? a.flags |= 65536 : (a.flags |= 128, c.flags |= 131072, c.flags &= -52805, 1 === c.tag && (null === c.alternate ? c.tag = 17 : (b = mh(-1, 1), b.tag = 2, nh(c, b, 1))), c.lanes |= 1), a;
        a.flags |= 65536;
        a.lanes = e;
        return a;
      }
      var Wi = ua.ReactCurrentOwner;
      var dh = false;
      function Xi(a, b, c, d) {
        b.child = null === a ? Vg(b, null, c, d) : Ug(b, a.child, c, d);
      }
      function Yi(a, b, c, d, e) {
        c = c.render;
        var f = b.ref;
        ch(b, e);
        d = Nh(a, b, c, d, f, e);
        c = Sh();
        if (null !== a && !dh) return b.updateQueue = a.updateQueue, b.flags &= -2053, a.lanes &= ~e, Zi(a, b, e);
        I && c && vg(b);
        b.flags |= 1;
        Xi(a, b, d, e);
        return b.child;
      }
      function $i(a, b, c, d, e) {
        if (null === a) {
          var f = c.type;
          if ("function" === typeof f && !aj(f) && void 0 === f.defaultProps && null === c.compare && void 0 === c.defaultProps) return b.tag = 15, b.type = f, bj(a, b, f, d, e);
          a = Rg(c.type, null, d, b, b.mode, e);
          a.ref = b.ref;
          a.return = b;
          return b.child = a;
        }
        f = a.child;
        if (0 === (a.lanes & e)) {
          var g = f.memoizedProps;
          c = c.compare;
          c = null !== c ? c : Ie;
          if (c(g, d) && a.ref === b.ref) return Zi(a, b, e);
        }
        b.flags |= 1;
        a = Pg(f, d);
        a.ref = b.ref;
        a.return = b;
        return b.child = a;
      }
      function bj(a, b, c, d, e) {
        if (null !== a) {
          var f = a.memoizedProps;
          if (Ie(f, d) && a.ref === b.ref) if (dh = false, b.pendingProps = d = f, 0 !== (a.lanes & e)) 0 !== (a.flags & 131072) && (dh = true);
          else return b.lanes = a.lanes, Zi(a, b, e);
        }
        return cj(a, b, c, d, e);
      }
      function dj(a, b, c) {
        var d = b.pendingProps, e = d.children, f = null !== a ? a.memoizedState : null;
        if ("hidden" === d.mode) if (0 === (b.mode & 1)) b.memoizedState = { baseLanes: 0, cachePool: null, transitions: null }, G(ej, fj), fj |= c;
        else {
          if (0 === (c & 1073741824)) return a = null !== f ? f.baseLanes | c : c, b.lanes = b.childLanes = 1073741824, b.memoizedState = { baseLanes: a, cachePool: null, transitions: null }, b.updateQueue = null, G(ej, fj), fj |= a, null;
          b.memoizedState = { baseLanes: 0, cachePool: null, transitions: null };
          d = null !== f ? f.baseLanes : c;
          G(ej, fj);
          fj |= d;
        }
        else null !== f ? (d = f.baseLanes | c, b.memoizedState = null) : d = c, G(ej, fj), fj |= d;
        Xi(a, b, e, c);
        return b.child;
      }
      function gj(a, b) {
        var c = b.ref;
        if (null === a && null !== c || null !== a && a.ref !== c) b.flags |= 512, b.flags |= 2097152;
      }
      function cj(a, b, c, d, e) {
        var f = Zf(c) ? Xf : H.current;
        f = Yf(b, f);
        ch(b, e);
        c = Nh(a, b, c, d, f, e);
        d = Sh();
        if (null !== a && !dh) return b.updateQueue = a.updateQueue, b.flags &= -2053, a.lanes &= ~e, Zi(a, b, e);
        I && d && vg(b);
        b.flags |= 1;
        Xi(a, b, c, e);
        return b.child;
      }
      function hj(a, b, c, d, e) {
        if (Zf(c)) {
          var f = true;
          cg(b);
        } else f = false;
        ch(b, e);
        if (null === b.stateNode) ij(a, b), Gi(b, c, d), Ii(b, c, d, e), d = true;
        else if (null === a) {
          var g = b.stateNode, h = b.memoizedProps;
          g.props = h;
          var k = g.context, l = c.contextType;
          "object" === typeof l && null !== l ? l = eh(l) : (l = Zf(c) ? Xf : H.current, l = Yf(b, l));
          var m = c.getDerivedStateFromProps, q = "function" === typeof m || "function" === typeof g.getSnapshotBeforeUpdate;
          q || "function" !== typeof g.UNSAFE_componentWillReceiveProps && "function" !== typeof g.componentWillReceiveProps || (h !== d || k !== l) && Hi(b, g, d, l);
          jh = false;
          var r = b.memoizedState;
          g.state = r;
          qh(b, d, g, e);
          k = b.memoizedState;
          h !== d || r !== k || Wf.current || jh ? ("function" === typeof m && (Di(b, c, m, d), k = b.memoizedState), (h = jh || Fi(b, c, h, d, r, k, l)) ? (q || "function" !== typeof g.UNSAFE_componentWillMount && "function" !== typeof g.componentWillMount || ("function" === typeof g.componentWillMount && g.componentWillMount(), "function" === typeof g.UNSAFE_componentWillMount && g.UNSAFE_componentWillMount()), "function" === typeof g.componentDidMount && (b.flags |= 4194308)) : ("function" === typeof g.componentDidMount && (b.flags |= 4194308), b.memoizedProps = d, b.memoizedState = k), g.props = d, g.state = k, g.context = l, d = h) : ("function" === typeof g.componentDidMount && (b.flags |= 4194308), d = false);
        } else {
          g = b.stateNode;
          lh(a, b);
          h = b.memoizedProps;
          l = b.type === b.elementType ? h : Ci(b.type, h);
          g.props = l;
          q = b.pendingProps;
          r = g.context;
          k = c.contextType;
          "object" === typeof k && null !== k ? k = eh(k) : (k = Zf(c) ? Xf : H.current, k = Yf(b, k));
          var y = c.getDerivedStateFromProps;
          (m = "function" === typeof y || "function" === typeof g.getSnapshotBeforeUpdate) || "function" !== typeof g.UNSAFE_componentWillReceiveProps && "function" !== typeof g.componentWillReceiveProps || (h !== q || r !== k) && Hi(b, g, d, k);
          jh = false;
          r = b.memoizedState;
          g.state = r;
          qh(b, d, g, e);
          var n = b.memoizedState;
          h !== q || r !== n || Wf.current || jh ? ("function" === typeof y && (Di(b, c, y, d), n = b.memoizedState), (l = jh || Fi(b, c, l, d, r, n, k) || false) ? (m || "function" !== typeof g.UNSAFE_componentWillUpdate && "function" !== typeof g.componentWillUpdate || ("function" === typeof g.componentWillUpdate && g.componentWillUpdate(d, n, k), "function" === typeof g.UNSAFE_componentWillUpdate && g.UNSAFE_componentWillUpdate(d, n, k)), "function" === typeof g.componentDidUpdate && (b.flags |= 4), "function" === typeof g.getSnapshotBeforeUpdate && (b.flags |= 1024)) : ("function" !== typeof g.componentDidUpdate || h === a.memoizedProps && r === a.memoizedState || (b.flags |= 4), "function" !== typeof g.getSnapshotBeforeUpdate || h === a.memoizedProps && r === a.memoizedState || (b.flags |= 1024), b.memoizedProps = d, b.memoizedState = n), g.props = d, g.state = n, g.context = k, d = l) : ("function" !== typeof g.componentDidUpdate || h === a.memoizedProps && r === a.memoizedState || (b.flags |= 4), "function" !== typeof g.getSnapshotBeforeUpdate || h === a.memoizedProps && r === a.memoizedState || (b.flags |= 1024), d = false);
        }
        return jj(a, b, c, d, f, e);
      }
      function jj(a, b, c, d, e, f) {
        gj(a, b);
        var g = 0 !== (b.flags & 128);
        if (!d && !g) return e && dg(b, c, false), Zi(a, b, f);
        d = b.stateNode;
        Wi.current = b;
        var h = g && "function" !== typeof c.getDerivedStateFromError ? null : d.render();
        b.flags |= 1;
        null !== a && g ? (b.child = Ug(b, a.child, null, f), b.child = Ug(b, null, h, f)) : Xi(a, b, h, f);
        b.memoizedState = d.state;
        e && dg(b, c, true);
        return b.child;
      }
      function kj(a) {
        var b = a.stateNode;
        b.pendingContext ? ag(a, b.pendingContext, b.pendingContext !== b.context) : b.context && ag(a, b.context, false);
        yh(a, b.containerInfo);
      }
      function lj(a, b, c, d, e) {
        Ig();
        Jg(e);
        b.flags |= 256;
        Xi(a, b, c, d);
        return b.child;
      }
      var mj = { dehydrated: null, treeContext: null, retryLane: 0 };
      function nj(a) {
        return { baseLanes: a, cachePool: null, transitions: null };
      }
      function oj(a, b, c) {
        var d = b.pendingProps, e = L.current, f = false, g = 0 !== (b.flags & 128), h;
        (h = g) || (h = null !== a && null === a.memoizedState ? false : 0 !== (e & 2));
        if (h) f = true, b.flags &= -129;
        else if (null === a || null !== a.memoizedState) e |= 1;
        G(L, e & 1);
        if (null === a) {
          Eg(b);
          a = b.memoizedState;
          if (null !== a && (a = a.dehydrated, null !== a)) return 0 === (b.mode & 1) ? b.lanes = 1 : "$!" === a.data ? b.lanes = 8 : b.lanes = 1073741824, null;
          g = d.children;
          a = d.fallback;
          return f ? (d = b.mode, f = b.child, g = { mode: "hidden", children: g }, 0 === (d & 1) && null !== f ? (f.childLanes = 0, f.pendingProps = g) : f = pj(g, d, 0, null), a = Tg(a, d, c, null), f.return = b, a.return = b, f.sibling = a, b.child = f, b.child.memoizedState = nj(c), b.memoizedState = mj, a) : qj(b, g);
        }
        e = a.memoizedState;
        if (null !== e && (h = e.dehydrated, null !== h)) return rj(a, b, g, d, h, e, c);
        if (f) {
          f = d.fallback;
          g = b.mode;
          e = a.child;
          h = e.sibling;
          var k = { mode: "hidden", children: d.children };
          0 === (g & 1) && b.child !== e ? (d = b.child, d.childLanes = 0, d.pendingProps = k, b.deletions = null) : (d = Pg(e, k), d.subtreeFlags = e.subtreeFlags & 14680064);
          null !== h ? f = Pg(h, f) : (f = Tg(f, g, c, null), f.flags |= 2);
          f.return = b;
          d.return = b;
          d.sibling = f;
          b.child = d;
          d = f;
          f = b.child;
          g = a.child.memoizedState;
          g = null === g ? nj(c) : { baseLanes: g.baseLanes | c, cachePool: null, transitions: g.transitions };
          f.memoizedState = g;
          f.childLanes = a.childLanes & ~c;
          b.memoizedState = mj;
          return d;
        }
        f = a.child;
        a = f.sibling;
        d = Pg(f, { mode: "visible", children: d.children });
        0 === (b.mode & 1) && (d.lanes = c);
        d.return = b;
        d.sibling = null;
        null !== a && (c = b.deletions, null === c ? (b.deletions = [a], b.flags |= 16) : c.push(a));
        b.child = d;
        b.memoizedState = null;
        return d;
      }
      function qj(a, b) {
        b = pj({ mode: "visible", children: b }, a.mode, 0, null);
        b.return = a;
        return a.child = b;
      }
      function sj(a, b, c, d) {
        null !== d && Jg(d);
        Ug(b, a.child, null, c);
        a = qj(b, b.pendingProps.children);
        a.flags |= 2;
        b.memoizedState = null;
        return a;
      }
      function rj(a, b, c, d, e, f, g) {
        if (c) {
          if (b.flags & 256) return b.flags &= -257, d = Ki(Error(p(422))), sj(a, b, g, d);
          if (null !== b.memoizedState) return b.child = a.child, b.flags |= 128, null;
          f = d.fallback;
          e = b.mode;
          d = pj({ mode: "visible", children: d.children }, e, 0, null);
          f = Tg(f, e, g, null);
          f.flags |= 2;
          d.return = b;
          f.return = b;
          d.sibling = f;
          b.child = d;
          0 !== (b.mode & 1) && Ug(b, a.child, null, g);
          b.child.memoizedState = nj(g);
          b.memoizedState = mj;
          return f;
        }
        if (0 === (b.mode & 1)) return sj(a, b, g, null);
        if ("$!" === e.data) {
          d = e.nextSibling && e.nextSibling.dataset;
          if (d) var h = d.dgst;
          d = h;
          f = Error(p(419));
          d = Ki(f, d, void 0);
          return sj(a, b, g, d);
        }
        h = 0 !== (g & a.childLanes);
        if (dh || h) {
          d = Q;
          if (null !== d) {
            switch (g & -g) {
              case 4:
                e = 2;
                break;
              case 16:
                e = 8;
                break;
              case 64:
              case 128:
              case 256:
              case 512:
              case 1024:
              case 2048:
              case 4096:
              case 8192:
              case 16384:
              case 32768:
              case 65536:
              case 131072:
              case 262144:
              case 524288:
              case 1048576:
              case 2097152:
              case 4194304:
              case 8388608:
              case 16777216:
              case 33554432:
              case 67108864:
                e = 32;
                break;
              case 536870912:
                e = 268435456;
                break;
              default:
                e = 0;
            }
            e = 0 !== (e & (d.suspendedLanes | g)) ? 0 : e;
            0 !== e && e !== f.retryLane && (f.retryLane = e, ih(a, e), gi(d, a, e, -1));
          }
          tj();
          d = Ki(Error(p(421)));
          return sj(a, b, g, d);
        }
        if ("$?" === e.data) return b.flags |= 128, b.child = a.child, b = uj.bind(null, a), e._reactRetry = b, null;
        a = f.treeContext;
        yg = Lf(e.nextSibling);
        xg = b;
        I = true;
        zg = null;
        null !== a && (og[pg++] = rg, og[pg++] = sg, og[pg++] = qg, rg = a.id, sg = a.overflow, qg = b);
        b = qj(b, d.children);
        b.flags |= 4096;
        return b;
      }
      function vj(a, b, c) {
        a.lanes |= b;
        var d = a.alternate;
        null !== d && (d.lanes |= b);
        bh(a.return, b, c);
      }
      function wj(a, b, c, d, e) {
        var f = a.memoizedState;
        null === f ? a.memoizedState = { isBackwards: b, rendering: null, renderingStartTime: 0, last: d, tail: c, tailMode: e } : (f.isBackwards = b, f.rendering = null, f.renderingStartTime = 0, f.last = d, f.tail = c, f.tailMode = e);
      }
      function xj(a, b, c) {
        var d = b.pendingProps, e = d.revealOrder, f = d.tail;
        Xi(a, b, d.children, c);
        d = L.current;
        if (0 !== (d & 2)) d = d & 1 | 2, b.flags |= 128;
        else {
          if (null !== a && 0 !== (a.flags & 128)) a: for (a = b.child; null !== a; ) {
            if (13 === a.tag) null !== a.memoizedState && vj(a, c, b);
            else if (19 === a.tag) vj(a, c, b);
            else if (null !== a.child) {
              a.child.return = a;
              a = a.child;
              continue;
            }
            if (a === b) break a;
            for (; null === a.sibling; ) {
              if (null === a.return || a.return === b) break a;
              a = a.return;
            }
            a.sibling.return = a.return;
            a = a.sibling;
          }
          d &= 1;
        }
        G(L, d);
        if (0 === (b.mode & 1)) b.memoizedState = null;
        else switch (e) {
          case "forwards":
            c = b.child;
            for (e = null; null !== c; ) a = c.alternate, null !== a && null === Ch(a) && (e = c), c = c.sibling;
            c = e;
            null === c ? (e = b.child, b.child = null) : (e = c.sibling, c.sibling = null);
            wj(b, false, e, c, f);
            break;
          case "backwards":
            c = null;
            e = b.child;
            for (b.child = null; null !== e; ) {
              a = e.alternate;
              if (null !== a && null === Ch(a)) {
                b.child = e;
                break;
              }
              a = e.sibling;
              e.sibling = c;
              c = e;
              e = a;
            }
            wj(b, true, c, null, f);
            break;
          case "together":
            wj(b, false, null, null, void 0);
            break;
          default:
            b.memoizedState = null;
        }
        return b.child;
      }
      function ij(a, b) {
        0 === (b.mode & 1) && null !== a && (a.alternate = null, b.alternate = null, b.flags |= 2);
      }
      function Zi(a, b, c) {
        null !== a && (b.dependencies = a.dependencies);
        rh |= b.lanes;
        if (0 === (c & b.childLanes)) return null;
        if (null !== a && b.child !== a.child) throw Error(p(153));
        if (null !== b.child) {
          a = b.child;
          c = Pg(a, a.pendingProps);
          b.child = c;
          for (c.return = b; null !== a.sibling; ) a = a.sibling, c = c.sibling = Pg(a, a.pendingProps), c.return = b;
          c.sibling = null;
        }
        return b.child;
      }
      function yj(a, b, c) {
        switch (b.tag) {
          case 3:
            kj(b);
            Ig();
            break;
          case 5:
            Ah(b);
            break;
          case 1:
            Zf(b.type) && cg(b);
            break;
          case 4:
            yh(b, b.stateNode.containerInfo);
            break;
          case 10:
            var d = b.type._context, e = b.memoizedProps.value;
            G(Wg, d._currentValue);
            d._currentValue = e;
            break;
          case 13:
            d = b.memoizedState;
            if (null !== d) {
              if (null !== d.dehydrated) return G(L, L.current & 1), b.flags |= 128, null;
              if (0 !== (c & b.child.childLanes)) return oj(a, b, c);
              G(L, L.current & 1);
              a = Zi(a, b, c);
              return null !== a ? a.sibling : null;
            }
            G(L, L.current & 1);
            break;
          case 19:
            d = 0 !== (c & b.childLanes);
            if (0 !== (a.flags & 128)) {
              if (d) return xj(a, b, c);
              b.flags |= 128;
            }
            e = b.memoizedState;
            null !== e && (e.rendering = null, e.tail = null, e.lastEffect = null);
            G(L, L.current);
            if (d) break;
            else return null;
          case 22:
          case 23:
            return b.lanes = 0, dj(a, b, c);
        }
        return Zi(a, b, c);
      }
      var zj;
      var Aj;
      var Bj;
      var Cj;
      zj = function(a, b) {
        for (var c = b.child; null !== c; ) {
          if (5 === c.tag || 6 === c.tag) a.appendChild(c.stateNode);
          else if (4 !== c.tag && null !== c.child) {
            c.child.return = c;
            c = c.child;
            continue;
          }
          if (c === b) break;
          for (; null === c.sibling; ) {
            if (null === c.return || c.return === b) return;
            c = c.return;
          }
          c.sibling.return = c.return;
          c = c.sibling;
        }
      };
      Aj = function() {
      };
      Bj = function(a, b, c, d) {
        var e = a.memoizedProps;
        if (e !== d) {
          a = b.stateNode;
          xh(uh.current);
          var f = null;
          switch (c) {
            case "input":
              e = Ya(a, e);
              d = Ya(a, d);
              f = [];
              break;
            case "select":
              e = A({}, e, { value: void 0 });
              d = A({}, d, { value: void 0 });
              f = [];
              break;
            case "textarea":
              e = gb(a, e);
              d = gb(a, d);
              f = [];
              break;
            default:
              "function" !== typeof e.onClick && "function" === typeof d.onClick && (a.onclick = Bf);
          }
          ub(c, d);
          var g;
          c = null;
          for (l in e) if (!d.hasOwnProperty(l) && e.hasOwnProperty(l) && null != e[l]) if ("style" === l) {
            var h = e[l];
            for (g in h) h.hasOwnProperty(g) && (c || (c = {}), c[g] = "");
          } else "dangerouslySetInnerHTML" !== l && "children" !== l && "suppressContentEditableWarning" !== l && "suppressHydrationWarning" !== l && "autoFocus" !== l && (ea.hasOwnProperty(l) ? f || (f = []) : (f = f || []).push(l, null));
          for (l in d) {
            var k = d[l];
            h = null != e ? e[l] : void 0;
            if (d.hasOwnProperty(l) && k !== h && (null != k || null != h)) if ("style" === l) if (h) {
              for (g in h) !h.hasOwnProperty(g) || k && k.hasOwnProperty(g) || (c || (c = {}), c[g] = "");
              for (g in k) k.hasOwnProperty(g) && h[g] !== k[g] && (c || (c = {}), c[g] = k[g]);
            } else c || (f || (f = []), f.push(
              l,
              c
            )), c = k;
            else "dangerouslySetInnerHTML" === l ? (k = k ? k.__html : void 0, h = h ? h.__html : void 0, null != k && h !== k && (f = f || []).push(l, k)) : "children" === l ? "string" !== typeof k && "number" !== typeof k || (f = f || []).push(l, "" + k) : "suppressContentEditableWarning" !== l && "suppressHydrationWarning" !== l && (ea.hasOwnProperty(l) ? (null != k && "onScroll" === l && D("scroll", a), f || h === k || (f = [])) : (f = f || []).push(l, k));
          }
          c && (f = f || []).push("style", c);
          var l = f;
          if (b.updateQueue = l) b.flags |= 4;
        }
      };
      Cj = function(a, b, c, d) {
        c !== d && (b.flags |= 4);
      };
      function Dj(a, b) {
        if (!I) switch (a.tailMode) {
          case "hidden":
            b = a.tail;
            for (var c = null; null !== b; ) null !== b.alternate && (c = b), b = b.sibling;
            null === c ? a.tail = null : c.sibling = null;
            break;
          case "collapsed":
            c = a.tail;
            for (var d = null; null !== c; ) null !== c.alternate && (d = c), c = c.sibling;
            null === d ? b || null === a.tail ? a.tail = null : a.tail.sibling = null : d.sibling = null;
        }
      }
      function S(a) {
        var b = null !== a.alternate && a.alternate.child === a.child, c = 0, d = 0;
        if (b) for (var e = a.child; null !== e; ) c |= e.lanes | e.childLanes, d |= e.subtreeFlags & 14680064, d |= e.flags & 14680064, e.return = a, e = e.sibling;
        else for (e = a.child; null !== e; ) c |= e.lanes | e.childLanes, d |= e.subtreeFlags, d |= e.flags, e.return = a, e = e.sibling;
        a.subtreeFlags |= d;
        a.childLanes = c;
        return b;
      }
      function Ej(a, b, c) {
        var d = b.pendingProps;
        wg(b);
        switch (b.tag) {
          case 2:
          case 16:
          case 15:
          case 0:
          case 11:
          case 7:
          case 8:
          case 12:
          case 9:
          case 14:
            return S(b), null;
          case 1:
            return Zf(b.type) && $f(), S(b), null;
          case 3:
            d = b.stateNode;
            zh();
            E(Wf);
            E(H);
            Eh();
            d.pendingContext && (d.context = d.pendingContext, d.pendingContext = null);
            if (null === a || null === a.child) Gg(b) ? b.flags |= 4 : null === a || a.memoizedState.isDehydrated && 0 === (b.flags & 256) || (b.flags |= 1024, null !== zg && (Fj(zg), zg = null));
            Aj(a, b);
            S(b);
            return null;
          case 5:
            Bh(b);
            var e = xh(wh.current);
            c = b.type;
            if (null !== a && null != b.stateNode) Bj(a, b, c, d, e), a.ref !== b.ref && (b.flags |= 512, b.flags |= 2097152);
            else {
              if (!d) {
                if (null === b.stateNode) throw Error(p(166));
                S(b);
                return null;
              }
              a = xh(uh.current);
              if (Gg(b)) {
                d = b.stateNode;
                c = b.type;
                var f = b.memoizedProps;
                d[Of] = b;
                d[Pf] = f;
                a = 0 !== (b.mode & 1);
                switch (c) {
                  case "dialog":
                    D("cancel", d);
                    D("close", d);
                    break;
                  case "iframe":
                  case "object":
                  case "embed":
                    D("load", d);
                    break;
                  case "video":
                  case "audio":
                    for (e = 0; e < lf.length; e++) D(lf[e], d);
                    break;
                  case "source":
                    D("error", d);
                    break;
                  case "img":
                  case "image":
                  case "link":
                    D(
                      "error",
                      d
                    );
                    D("load", d);
                    break;
                  case "details":
                    D("toggle", d);
                    break;
                  case "input":
                    Za(d, f);
                    D("invalid", d);
                    break;
                  case "select":
                    d._wrapperState = { wasMultiple: !!f.multiple };
                    D("invalid", d);
                    break;
                  case "textarea":
                    hb(d, f), D("invalid", d);
                }
                ub(c, f);
                e = null;
                for (var g in f) if (f.hasOwnProperty(g)) {
                  var h = f[g];
                  "children" === g ? "string" === typeof h ? d.textContent !== h && (true !== f.suppressHydrationWarning && Af(d.textContent, h, a), e = ["children", h]) : "number" === typeof h && d.textContent !== "" + h && (true !== f.suppressHydrationWarning && Af(
                    d.textContent,
                    h,
                    a
                  ), e = ["children", "" + h]) : ea.hasOwnProperty(g) && null != h && "onScroll" === g && D("scroll", d);
                }
                switch (c) {
                  case "input":
                    Va(d);
                    db(d, f, true);
                    break;
                  case "textarea":
                    Va(d);
                    jb(d);
                    break;
                  case "select":
                  case "option":
                    break;
                  default:
                    "function" === typeof f.onClick && (d.onclick = Bf);
                }
                d = e;
                b.updateQueue = d;
                null !== d && (b.flags |= 4);
              } else {
                g = 9 === e.nodeType ? e : e.ownerDocument;
                "http://www.w3.org/1999/xhtml" === a && (a = kb(c));
                "http://www.w3.org/1999/xhtml" === a ? "script" === c ? (a = g.createElement("div"), a.innerHTML = "<script><\/script>", a = a.removeChild(a.firstChild)) : "string" === typeof d.is ? a = g.createElement(c, { is: d.is }) : (a = g.createElement(c), "select" === c && (g = a, d.multiple ? g.multiple = true : d.size && (g.size = d.size))) : a = g.createElementNS(a, c);
                a[Of] = b;
                a[Pf] = d;
                zj(a, b, false, false);
                b.stateNode = a;
                a: {
                  g = vb(c, d);
                  switch (c) {
                    case "dialog":
                      D("cancel", a);
                      D("close", a);
                      e = d;
                      break;
                    case "iframe":
                    case "object":
                    case "embed":
                      D("load", a);
                      e = d;
                      break;
                    case "video":
                    case "audio":
                      for (e = 0; e < lf.length; e++) D(lf[e], a);
                      e = d;
                      break;
                    case "source":
                      D("error", a);
                      e = d;
                      break;
                    case "img":
                    case "image":
                    case "link":
                      D(
                        "error",
                        a
                      );
                      D("load", a);
                      e = d;
                      break;
                    case "details":
                      D("toggle", a);
                      e = d;
                      break;
                    case "input":
                      Za(a, d);
                      e = Ya(a, d);
                      D("invalid", a);
                      break;
                    case "option":
                      e = d;
                      break;
                    case "select":
                      a._wrapperState = { wasMultiple: !!d.multiple };
                      e = A({}, d, { value: void 0 });
                      D("invalid", a);
                      break;
                    case "textarea":
                      hb(a, d);
                      e = gb(a, d);
                      D("invalid", a);
                      break;
                    default:
                      e = d;
                  }
                  ub(c, e);
                  h = e;
                  for (f in h) if (h.hasOwnProperty(f)) {
                    var k = h[f];
                    "style" === f ? sb(a, k) : "dangerouslySetInnerHTML" === f ? (k = k ? k.__html : void 0, null != k && nb(a, k)) : "children" === f ? "string" === typeof k ? ("textarea" !== c || "" !== k) && ob(a, k) : "number" === typeof k && ob(a, "" + k) : "suppressContentEditableWarning" !== f && "suppressHydrationWarning" !== f && "autoFocus" !== f && (ea.hasOwnProperty(f) ? null != k && "onScroll" === f && D("scroll", a) : null != k && ta(a, f, k, g));
                  }
                  switch (c) {
                    case "input":
                      Va(a);
                      db(a, d, false);
                      break;
                    case "textarea":
                      Va(a);
                      jb(a);
                      break;
                    case "option":
                      null != d.value && a.setAttribute("value", "" + Sa(d.value));
                      break;
                    case "select":
                      a.multiple = !!d.multiple;
                      f = d.value;
                      null != f ? fb(a, !!d.multiple, f, false) : null != d.defaultValue && fb(
                        a,
                        !!d.multiple,
                        d.defaultValue,
                        true
                      );
                      break;
                    default:
                      "function" === typeof e.onClick && (a.onclick = Bf);
                  }
                  switch (c) {
                    case "button":
                    case "input":
                    case "select":
                    case "textarea":
                      d = !!d.autoFocus;
                      break a;
                    case "img":
                      d = true;
                      break a;
                    default:
                      d = false;
                  }
                }
                d && (b.flags |= 4);
              }
              null !== b.ref && (b.flags |= 512, b.flags |= 2097152);
            }
            S(b);
            return null;
          case 6:
            if (a && null != b.stateNode) Cj(a, b, a.memoizedProps, d);
            else {
              if ("string" !== typeof d && null === b.stateNode) throw Error(p(166));
              c = xh(wh.current);
              xh(uh.current);
              if (Gg(b)) {
                d = b.stateNode;
                c = b.memoizedProps;
                d[Of] = b;
                if (f = d.nodeValue !== c) {
                  if (a = xg, null !== a) switch (a.tag) {
                    case 3:
                      Af(d.nodeValue, c, 0 !== (a.mode & 1));
                      break;
                    case 5:
                      true !== a.memoizedProps.suppressHydrationWarning && Af(d.nodeValue, c, 0 !== (a.mode & 1));
                  }
                }
                f && (b.flags |= 4);
              } else d = (9 === c.nodeType ? c : c.ownerDocument).createTextNode(d), d[Of] = b, b.stateNode = d;
            }
            S(b);
            return null;
          case 13:
            E(L);
            d = b.memoizedState;
            if (null === a || null !== a.memoizedState && null !== a.memoizedState.dehydrated) {
              if (I && null !== yg && 0 !== (b.mode & 1) && 0 === (b.flags & 128)) Hg(), Ig(), b.flags |= 98560, f = false;
              else if (f = Gg(b), null !== d && null !== d.dehydrated) {
                if (null === a) {
                  if (!f) throw Error(p(318));
                  f = b.memoizedState;
                  f = null !== f ? f.dehydrated : null;
                  if (!f) throw Error(p(317));
                  f[Of] = b;
                } else Ig(), 0 === (b.flags & 128) && (b.memoizedState = null), b.flags |= 4;
                S(b);
                f = false;
              } else null !== zg && (Fj(zg), zg = null), f = true;
              if (!f) return b.flags & 65536 ? b : null;
            }
            if (0 !== (b.flags & 128)) return b.lanes = c, b;
            d = null !== d;
            d !== (null !== a && null !== a.memoizedState) && d && (b.child.flags |= 8192, 0 !== (b.mode & 1) && (null === a || 0 !== (L.current & 1) ? 0 === T && (T = 3) : tj()));
            null !== b.updateQueue && (b.flags |= 4);
            S(b);
            return null;
          case 4:
            return zh(), Aj(a, b), null === a && sf(b.stateNode.containerInfo), S(b), null;
          case 10:
            return ah(b.type._context), S(b), null;
          case 17:
            return Zf(b.type) && $f(), S(b), null;
          case 19:
            E(L);
            f = b.memoizedState;
            if (null === f) return S(b), null;
            d = 0 !== (b.flags & 128);
            g = f.rendering;
            if (null === g) if (d) Dj(f, false);
            else {
              if (0 !== T || null !== a && 0 !== (a.flags & 128)) for (a = b.child; null !== a; ) {
                g = Ch(a);
                if (null !== g) {
                  b.flags |= 128;
                  Dj(f, false);
                  d = g.updateQueue;
                  null !== d && (b.updateQueue = d, b.flags |= 4);
                  b.subtreeFlags = 0;
                  d = c;
                  for (c = b.child; null !== c; ) f = c, a = d, f.flags &= 14680066, g = f.alternate, null === g ? (f.childLanes = 0, f.lanes = a, f.child = null, f.subtreeFlags = 0, f.memoizedProps = null, f.memoizedState = null, f.updateQueue = null, f.dependencies = null, f.stateNode = null) : (f.childLanes = g.childLanes, f.lanes = g.lanes, f.child = g.child, f.subtreeFlags = 0, f.deletions = null, f.memoizedProps = g.memoizedProps, f.memoizedState = g.memoizedState, f.updateQueue = g.updateQueue, f.type = g.type, a = g.dependencies, f.dependencies = null === a ? null : { lanes: a.lanes, firstContext: a.firstContext }), c = c.sibling;
                  G(L, L.current & 1 | 2);
                  return b.child;
                }
                a = a.sibling;
              }
              null !== f.tail && B() > Gj && (b.flags |= 128, d = true, Dj(f, false), b.lanes = 4194304);
            }
            else {
              if (!d) if (a = Ch(g), null !== a) {
                if (b.flags |= 128, d = true, c = a.updateQueue, null !== c && (b.updateQueue = c, b.flags |= 4), Dj(f, true), null === f.tail && "hidden" === f.tailMode && !g.alternate && !I) return S(b), null;
              } else 2 * B() - f.renderingStartTime > Gj && 1073741824 !== c && (b.flags |= 128, d = true, Dj(f, false), b.lanes = 4194304);
              f.isBackwards ? (g.sibling = b.child, b.child = g) : (c = f.last, null !== c ? c.sibling = g : b.child = g, f.last = g);
            }
            if (null !== f.tail) return b = f.tail, f.rendering = b, f.tail = b.sibling, f.renderingStartTime = B(), b.sibling = null, c = L.current, G(L, d ? c & 1 | 2 : c & 1), b;
            S(b);
            return null;
          case 22:
          case 23:
            return Hj(), d = null !== b.memoizedState, null !== a && null !== a.memoizedState !== d && (b.flags |= 8192), d && 0 !== (b.mode & 1) ? 0 !== (fj & 1073741824) && (S(b), b.subtreeFlags & 6 && (b.flags |= 8192)) : S(b), null;
          case 24:
            return null;
          case 25:
            return null;
        }
        throw Error(p(156, b.tag));
      }
      function Ij(a, b) {
        wg(b);
        switch (b.tag) {
          case 1:
            return Zf(b.type) && $f(), a = b.flags, a & 65536 ? (b.flags = a & -65537 | 128, b) : null;
          case 3:
            return zh(), E(Wf), E(H), Eh(), a = b.flags, 0 !== (a & 65536) && 0 === (a & 128) ? (b.flags = a & -65537 | 128, b) : null;
          case 5:
            return Bh(b), null;
          case 13:
            E(L);
            a = b.memoizedState;
            if (null !== a && null !== a.dehydrated) {
              if (null === b.alternate) throw Error(p(340));
              Ig();
            }
            a = b.flags;
            return a & 65536 ? (b.flags = a & -65537 | 128, b) : null;
          case 19:
            return E(L), null;
          case 4:
            return zh(), null;
          case 10:
            return ah(b.type._context), null;
          case 22:
          case 23:
            return Hj(), null;
          case 24:
            return null;
          default:
            return null;
        }
      }
      var Jj = false;
      var U = false;
      var Kj = "function" === typeof WeakSet ? WeakSet : Set;
      var V = null;
      function Lj(a, b) {
        var c = a.ref;
        if (null !== c) if ("function" === typeof c) try {
          c(null);
        } catch (d) {
          W(a, b, d);
        }
        else c.current = null;
      }
      function Mj(a, b, c) {
        try {
          c();
        } catch (d) {
          W(a, b, d);
        }
      }
      var Nj = false;
      function Oj(a, b) {
        Cf = dd;
        a = Me();
        if (Ne(a)) {
          if ("selectionStart" in a) var c = { start: a.selectionStart, end: a.selectionEnd };
          else a: {
            c = (c = a.ownerDocument) && c.defaultView || window;
            var d = c.getSelection && c.getSelection();
            if (d && 0 !== d.rangeCount) {
              c = d.anchorNode;
              var e = d.anchorOffset, f = d.focusNode;
              d = d.focusOffset;
              try {
                c.nodeType, f.nodeType;
              } catch (F) {
                c = null;
                break a;
              }
              var g = 0, h = -1, k = -1, l = 0, m = 0, q = a, r = null;
              b: for (; ; ) {
                for (var y; ; ) {
                  q !== c || 0 !== e && 3 !== q.nodeType || (h = g + e);
                  q !== f || 0 !== d && 3 !== q.nodeType || (k = g + d);
                  3 === q.nodeType && (g += q.nodeValue.length);
                  if (null === (y = q.firstChild)) break;
                  r = q;
                  q = y;
                }
                for (; ; ) {
                  if (q === a) break b;
                  r === c && ++l === e && (h = g);
                  r === f && ++m === d && (k = g);
                  if (null !== (y = q.nextSibling)) break;
                  q = r;
                  r = q.parentNode;
                }
                q = y;
              }
              c = -1 === h || -1 === k ? null : { start: h, end: k };
            } else c = null;
          }
          c = c || { start: 0, end: 0 };
        } else c = null;
        Df = { focusedElem: a, selectionRange: c };
        dd = false;
        for (V = b; null !== V; ) if (b = V, a = b.child, 0 !== (b.subtreeFlags & 1028) && null !== a) a.return = b, V = a;
        else for (; null !== V; ) {
          b = V;
          try {
            var n = b.alternate;
            if (0 !== (b.flags & 1024)) switch (b.tag) {
              case 0:
              case 11:
              case 15:
                break;
              case 1:
                if (null !== n) {
                  var t = n.memoizedProps, J = n.memoizedState, x = b.stateNode, w = x.getSnapshotBeforeUpdate(b.elementType === b.type ? t : Ci(b.type, t), J);
                  x.__reactInternalSnapshotBeforeUpdate = w;
                }
                break;
              case 3:
                var u = b.stateNode.containerInfo;
                1 === u.nodeType ? u.textContent = "" : 9 === u.nodeType && u.documentElement && u.removeChild(u.documentElement);
                break;
              case 5:
              case 6:
              case 4:
              case 17:
                break;
              default:
                throw Error(p(163));
            }
          } catch (F) {
            W(b, b.return, F);
          }
          a = b.sibling;
          if (null !== a) {
            a.return = b.return;
            V = a;
            break;
          }
          V = b.return;
        }
        n = Nj;
        Nj = false;
        return n;
      }
      function Pj(a, b, c) {
        var d = b.updateQueue;
        d = null !== d ? d.lastEffect : null;
        if (null !== d) {
          var e = d = d.next;
          do {
            if ((e.tag & a) === a) {
              var f = e.destroy;
              e.destroy = void 0;
              void 0 !== f && Mj(b, c, f);
            }
            e = e.next;
          } while (e !== d);
        }
      }
      function Qj(a, b) {
        b = b.updateQueue;
        b = null !== b ? b.lastEffect : null;
        if (null !== b) {
          var c = b = b.next;
          do {
            if ((c.tag & a) === a) {
              var d = c.create;
              c.destroy = d();
            }
            c = c.next;
          } while (c !== b);
        }
      }
      function Rj(a) {
        var b = a.ref;
        if (null !== b) {
          var c = a.stateNode;
          switch (a.tag) {
            case 5:
              a = c;
              break;
            default:
              a = c;
          }
          "function" === typeof b ? b(a) : b.current = a;
        }
      }
      function Sj(a) {
        var b = a.alternate;
        null !== b && (a.alternate = null, Sj(b));
        a.child = null;
        a.deletions = null;
        a.sibling = null;
        5 === a.tag && (b = a.stateNode, null !== b && (delete b[Of], delete b[Pf], delete b[of], delete b[Qf], delete b[Rf]));
        a.stateNode = null;
        a.return = null;
        a.dependencies = null;
        a.memoizedProps = null;
        a.memoizedState = null;
        a.pendingProps = null;
        a.stateNode = null;
        a.updateQueue = null;
      }
      function Tj(a) {
        return 5 === a.tag || 3 === a.tag || 4 === a.tag;
      }
      function Uj(a) {
        a: for (; ; ) {
          for (; null === a.sibling; ) {
            if (null === a.return || Tj(a.return)) return null;
            a = a.return;
          }
          a.sibling.return = a.return;
          for (a = a.sibling; 5 !== a.tag && 6 !== a.tag && 18 !== a.tag; ) {
            if (a.flags & 2) continue a;
            if (null === a.child || 4 === a.tag) continue a;
            else a.child.return = a, a = a.child;
          }
          if (!(a.flags & 2)) return a.stateNode;
        }
      }
      function Vj(a, b, c) {
        var d = a.tag;
        if (5 === d || 6 === d) a = a.stateNode, b ? 8 === c.nodeType ? c.parentNode.insertBefore(a, b) : c.insertBefore(a, b) : (8 === c.nodeType ? (b = c.parentNode, b.insertBefore(a, c)) : (b = c, b.appendChild(a)), c = c._reactRootContainer, null !== c && void 0 !== c || null !== b.onclick || (b.onclick = Bf));
        else if (4 !== d && (a = a.child, null !== a)) for (Vj(a, b, c), a = a.sibling; null !== a; ) Vj(a, b, c), a = a.sibling;
      }
      function Wj(a, b, c) {
        var d = a.tag;
        if (5 === d || 6 === d) a = a.stateNode, b ? c.insertBefore(a, b) : c.appendChild(a);
        else if (4 !== d && (a = a.child, null !== a)) for (Wj(a, b, c), a = a.sibling; null !== a; ) Wj(a, b, c), a = a.sibling;
      }
      var X = null;
      var Xj = false;
      function Yj(a, b, c) {
        for (c = c.child; null !== c; ) Zj(a, b, c), c = c.sibling;
      }
      function Zj(a, b, c) {
        if (lc && "function" === typeof lc.onCommitFiberUnmount) try {
          lc.onCommitFiberUnmount(kc, c);
        } catch (h) {
        }
        switch (c.tag) {
          case 5:
            U || Lj(c, b);
          case 6:
            var d = X, e = Xj;
            X = null;
            Yj(a, b, c);
            X = d;
            Xj = e;
            null !== X && (Xj ? (a = X, c = c.stateNode, 8 === a.nodeType ? a.parentNode.removeChild(c) : a.removeChild(c)) : X.removeChild(c.stateNode));
            break;
          case 18:
            null !== X && (Xj ? (a = X, c = c.stateNode, 8 === a.nodeType ? Kf(a.parentNode, c) : 1 === a.nodeType && Kf(a, c), bd(a)) : Kf(X, c.stateNode));
            break;
          case 4:
            d = X;
            e = Xj;
            X = c.stateNode.containerInfo;
            Xj = true;
            Yj(a, b, c);
            X = d;
            Xj = e;
            break;
          case 0:
          case 11:
          case 14:
          case 15:
            if (!U && (d = c.updateQueue, null !== d && (d = d.lastEffect, null !== d))) {
              e = d = d.next;
              do {
                var f = e, g = f.destroy;
                f = f.tag;
                void 0 !== g && (0 !== (f & 2) ? Mj(c, b, g) : 0 !== (f & 4) && Mj(c, b, g));
                e = e.next;
              } while (e !== d);
            }
            Yj(a, b, c);
            break;
          case 1:
            if (!U && (Lj(c, b), d = c.stateNode, "function" === typeof d.componentWillUnmount)) try {
              d.props = c.memoizedProps, d.state = c.memoizedState, d.componentWillUnmount();
            } catch (h) {
              W(c, b, h);
            }
            Yj(a, b, c);
            break;
          case 21:
            Yj(a, b, c);
            break;
          case 22:
            c.mode & 1 ? (U = (d = U) || null !== c.memoizedState, Yj(a, b, c), U = d) : Yj(a, b, c);
            break;
          default:
            Yj(a, b, c);
        }
      }
      function ak(a) {
        var b = a.updateQueue;
        if (null !== b) {
          a.updateQueue = null;
          var c = a.stateNode;
          null === c && (c = a.stateNode = new Kj());
          b.forEach(function(b2) {
            var d = bk.bind(null, a, b2);
            c.has(b2) || (c.add(b2), b2.then(d, d));
          });
        }
      }
      function ck(a, b) {
        var c = b.deletions;
        if (null !== c) for (var d = 0; d < c.length; d++) {
          var e = c[d];
          try {
            var f = a, g = b, h = g;
            a: for (; null !== h; ) {
              switch (h.tag) {
                case 5:
                  X = h.stateNode;
                  Xj = false;
                  break a;
                case 3:
                  X = h.stateNode.containerInfo;
                  Xj = true;
                  break a;
                case 4:
                  X = h.stateNode.containerInfo;
                  Xj = true;
                  break a;
              }
              h = h.return;
            }
            if (null === X) throw Error(p(160));
            Zj(f, g, e);
            X = null;
            Xj = false;
            var k = e.alternate;
            null !== k && (k.return = null);
            e.return = null;
          } catch (l) {
            W(e, b, l);
          }
        }
        if (b.subtreeFlags & 12854) for (b = b.child; null !== b; ) dk(b, a), b = b.sibling;
      }
      function dk(a, b) {
        var c = a.alternate, d = a.flags;
        switch (a.tag) {
          case 0:
          case 11:
          case 14:
          case 15:
            ck(b, a);
            ek(a);
            if (d & 4) {
              try {
                Pj(3, a, a.return), Qj(3, a);
              } catch (t) {
                W(a, a.return, t);
              }
              try {
                Pj(5, a, a.return);
              } catch (t) {
                W(a, a.return, t);
              }
            }
            break;
          case 1:
            ck(b, a);
            ek(a);
            d & 512 && null !== c && Lj(c, c.return);
            break;
          case 5:
            ck(b, a);
            ek(a);
            d & 512 && null !== c && Lj(c, c.return);
            if (a.flags & 32) {
              var e = a.stateNode;
              try {
                ob(e, "");
              } catch (t) {
                W(a, a.return, t);
              }
            }
            if (d & 4 && (e = a.stateNode, null != e)) {
              var f = a.memoizedProps, g = null !== c ? c.memoizedProps : f, h = a.type, k = a.updateQueue;
              a.updateQueue = null;
              if (null !== k) try {
                "input" === h && "radio" === f.type && null != f.name && ab(e, f);
                vb(h, g);
                var l = vb(h, f);
                for (g = 0; g < k.length; g += 2) {
                  var m = k[g], q = k[g + 1];
                  "style" === m ? sb(e, q) : "dangerouslySetInnerHTML" === m ? nb(e, q) : "children" === m ? ob(e, q) : ta(e, m, q, l);
                }
                switch (h) {
                  case "input":
                    bb(e, f);
                    break;
                  case "textarea":
                    ib(e, f);
                    break;
                  case "select":
                    var r = e._wrapperState.wasMultiple;
                    e._wrapperState.wasMultiple = !!f.multiple;
                    var y = f.value;
                    null != y ? fb(e, !!f.multiple, y, false) : r !== !!f.multiple && (null != f.defaultValue ? fb(
                      e,
                      !!f.multiple,
                      f.defaultValue,
                      true
                    ) : fb(e, !!f.multiple, f.multiple ? [] : "", false));
                }
                e[Pf] = f;
              } catch (t) {
                W(a, a.return, t);
              }
            }
            break;
          case 6:
            ck(b, a);
            ek(a);
            if (d & 4) {
              if (null === a.stateNode) throw Error(p(162));
              e = a.stateNode;
              f = a.memoizedProps;
              try {
                e.nodeValue = f;
              } catch (t) {
                W(a, a.return, t);
              }
            }
            break;
          case 3:
            ck(b, a);
            ek(a);
            if (d & 4 && null !== c && c.memoizedState.isDehydrated) try {
              bd(b.containerInfo);
            } catch (t) {
              W(a, a.return, t);
            }
            break;
          case 4:
            ck(b, a);
            ek(a);
            break;
          case 13:
            ck(b, a);
            ek(a);
            e = a.child;
            e.flags & 8192 && (f = null !== e.memoizedState, e.stateNode.isHidden = f, !f || null !== e.alternate && null !== e.alternate.memoizedState || (fk = B()));
            d & 4 && ak(a);
            break;
          case 22:
            m = null !== c && null !== c.memoizedState;
            a.mode & 1 ? (U = (l = U) || m, ck(b, a), U = l) : ck(b, a);
            ek(a);
            if (d & 8192) {
              l = null !== a.memoizedState;
              if ((a.stateNode.isHidden = l) && !m && 0 !== (a.mode & 1)) for (V = a, m = a.child; null !== m; ) {
                for (q = V = m; null !== V; ) {
                  r = V;
                  y = r.child;
                  switch (r.tag) {
                    case 0:
                    case 11:
                    case 14:
                    case 15:
                      Pj(4, r, r.return);
                      break;
                    case 1:
                      Lj(r, r.return);
                      var n = r.stateNode;
                      if ("function" === typeof n.componentWillUnmount) {
                        d = r;
                        c = r.return;
                        try {
                          b = d, n.props = b.memoizedProps, n.state = b.memoizedState, n.componentWillUnmount();
                        } catch (t) {
                          W(d, c, t);
                        }
                      }
                      break;
                    case 5:
                      Lj(r, r.return);
                      break;
                    case 22:
                      if (null !== r.memoizedState) {
                        gk(q);
                        continue;
                      }
                  }
                  null !== y ? (y.return = r, V = y) : gk(q);
                }
                m = m.sibling;
              }
              a: for (m = null, q = a; ; ) {
                if (5 === q.tag) {
                  if (null === m) {
                    m = q;
                    try {
                      e = q.stateNode, l ? (f = e.style, "function" === typeof f.setProperty ? f.setProperty("display", "none", "important") : f.display = "none") : (h = q.stateNode, k = q.memoizedProps.style, g = void 0 !== k && null !== k && k.hasOwnProperty("display") ? k.display : null, h.style.display = rb("display", g));
                    } catch (t) {
                      W(a, a.return, t);
                    }
                  }
                } else if (6 === q.tag) {
                  if (null === m) try {
                    q.stateNode.nodeValue = l ? "" : q.memoizedProps;
                  } catch (t) {
                    W(a, a.return, t);
                  }
                } else if ((22 !== q.tag && 23 !== q.tag || null === q.memoizedState || q === a) && null !== q.child) {
                  q.child.return = q;
                  q = q.child;
                  continue;
                }
                if (q === a) break a;
                for (; null === q.sibling; ) {
                  if (null === q.return || q.return === a) break a;
                  m === q && (m = null);
                  q = q.return;
                }
                m === q && (m = null);
                q.sibling.return = q.return;
                q = q.sibling;
              }
            }
            break;
          case 19:
            ck(b, a);
            ek(a);
            d & 4 && ak(a);
            break;
          case 21:
            break;
          default:
            ck(
              b,
              a
            ), ek(a);
        }
      }
      function ek(a) {
        var b = a.flags;
        if (b & 2) {
          try {
            a: {
              for (var c = a.return; null !== c; ) {
                if (Tj(c)) {
                  var d = c;
                  break a;
                }
                c = c.return;
              }
              throw Error(p(160));
            }
            switch (d.tag) {
              case 5:
                var e = d.stateNode;
                d.flags & 32 && (ob(e, ""), d.flags &= -33);
                var f = Uj(a);
                Wj(a, f, e);
                break;
              case 3:
              case 4:
                var g = d.stateNode.containerInfo, h = Uj(a);
                Vj(a, h, g);
                break;
              default:
                throw Error(p(161));
            }
          } catch (k) {
            W(a, a.return, k);
          }
          a.flags &= -3;
        }
        b & 4096 && (a.flags &= -4097);
      }
      function hk(a, b, c) {
        V = a;
        ik(a, b, c);
      }
      function ik(a, b, c) {
        for (var d = 0 !== (a.mode & 1); null !== V; ) {
          var e = V, f = e.child;
          if (22 === e.tag && d) {
            var g = null !== e.memoizedState || Jj;
            if (!g) {
              var h = e.alternate, k = null !== h && null !== h.memoizedState || U;
              h = Jj;
              var l = U;
              Jj = g;
              if ((U = k) && !l) for (V = e; null !== V; ) g = V, k = g.child, 22 === g.tag && null !== g.memoizedState ? jk(e) : null !== k ? (k.return = g, V = k) : jk(e);
              for (; null !== f; ) V = f, ik(f, b, c), f = f.sibling;
              V = e;
              Jj = h;
              U = l;
            }
            kk(a, b, c);
          } else 0 !== (e.subtreeFlags & 8772) && null !== f ? (f.return = e, V = f) : kk(a, b, c);
        }
      }
      function kk(a) {
        for (; null !== V; ) {
          var b = V;
          if (0 !== (b.flags & 8772)) {
            var c = b.alternate;
            try {
              if (0 !== (b.flags & 8772)) switch (b.tag) {
                case 0:
                case 11:
                case 15:
                  U || Qj(5, b);
                  break;
                case 1:
                  var d = b.stateNode;
                  if (b.flags & 4 && !U) if (null === c) d.componentDidMount();
                  else {
                    var e = b.elementType === b.type ? c.memoizedProps : Ci(b.type, c.memoizedProps);
                    d.componentDidUpdate(e, c.memoizedState, d.__reactInternalSnapshotBeforeUpdate);
                  }
                  var f = b.updateQueue;
                  null !== f && sh(b, f, d);
                  break;
                case 3:
                  var g = b.updateQueue;
                  if (null !== g) {
                    c = null;
                    if (null !== b.child) switch (b.child.tag) {
                      case 5:
                        c = b.child.stateNode;
                        break;
                      case 1:
                        c = b.child.stateNode;
                    }
                    sh(b, g, c);
                  }
                  break;
                case 5:
                  var h = b.stateNode;
                  if (null === c && b.flags & 4) {
                    c = h;
                    var k = b.memoizedProps;
                    switch (b.type) {
                      case "button":
                      case "input":
                      case "select":
                      case "textarea":
                        k.autoFocus && c.focus();
                        break;
                      case "img":
                        k.src && (c.src = k.src);
                    }
                  }
                  break;
                case 6:
                  break;
                case 4:
                  break;
                case 12:
                  break;
                case 13:
                  if (null === b.memoizedState) {
                    var l = b.alternate;
                    if (null !== l) {
                      var m = l.memoizedState;
                      if (null !== m) {
                        var q = m.dehydrated;
                        null !== q && bd(q);
                      }
                    }
                  }
                  break;
                case 19:
                case 17:
                case 21:
                case 22:
                case 23:
                case 25:
                  break;
                default:
                  throw Error(p(163));
              }
              U || b.flags & 512 && Rj(b);
            } catch (r) {
              W(b, b.return, r);
            }
          }
          if (b === a) {
            V = null;
            break;
          }
          c = b.sibling;
          if (null !== c) {
            c.return = b.return;
            V = c;
            break;
          }
          V = b.return;
        }
      }
      function gk(a) {
        for (; null !== V; ) {
          var b = V;
          if (b === a) {
            V = null;
            break;
          }
          var c = b.sibling;
          if (null !== c) {
            c.return = b.return;
            V = c;
            break;
          }
          V = b.return;
        }
      }
      function jk(a) {
        for (; null !== V; ) {
          var b = V;
          try {
            switch (b.tag) {
              case 0:
              case 11:
              case 15:
                var c = b.return;
                try {
                  Qj(4, b);
                } catch (k) {
                  W(b, c, k);
                }
                break;
              case 1:
                var d = b.stateNode;
                if ("function" === typeof d.componentDidMount) {
                  var e = b.return;
                  try {
                    d.componentDidMount();
                  } catch (k) {
                    W(b, e, k);
                  }
                }
                var f = b.return;
                try {
                  Rj(b);
                } catch (k) {
                  W(b, f, k);
                }
                break;
              case 5:
                var g = b.return;
                try {
                  Rj(b);
                } catch (k) {
                  W(b, g, k);
                }
            }
          } catch (k) {
            W(b, b.return, k);
          }
          if (b === a) {
            V = null;
            break;
          }
          var h = b.sibling;
          if (null !== h) {
            h.return = b.return;
            V = h;
            break;
          }
          V = b.return;
        }
      }
      var lk = Math.ceil;
      var mk = ua.ReactCurrentDispatcher;
      var nk = ua.ReactCurrentOwner;
      var ok = ua.ReactCurrentBatchConfig;
      var K = 0;
      var Q = null;
      var Y = null;
      var Z = 0;
      var fj = 0;
      var ej = Uf(0);
      var T = 0;
      var pk = null;
      var rh = 0;
      var qk = 0;
      var rk = 0;
      var sk = null;
      var tk = null;
      var fk = 0;
      var Gj = Infinity;
      var uk = null;
      var Oi = false;
      var Pi = null;
      var Ri = null;
      var vk = false;
      var wk = null;
      var xk = 0;
      var yk = 0;
      var zk = null;
      var Ak = -1;
      var Bk = 0;
      function R() {
        return 0 !== (K & 6) ? B() : -1 !== Ak ? Ak : Ak = B();
      }
      function yi(a) {
        if (0 === (a.mode & 1)) return 1;
        if (0 !== (K & 2) && 0 !== Z) return Z & -Z;
        if (null !== Kg.transition) return 0 === Bk && (Bk = yc()), Bk;
        a = C;
        if (0 !== a) return a;
        a = window.event;
        a = void 0 === a ? 16 : jd(a.type);
        return a;
      }
      function gi(a, b, c, d) {
        if (50 < yk) throw yk = 0, zk = null, Error(p(185));
        Ac(a, c, d);
        if (0 === (K & 2) || a !== Q) a === Q && (0 === (K & 2) && (qk |= c), 4 === T && Ck(a, Z)), Dk(a, d), 1 === c && 0 === K && 0 === (b.mode & 1) && (Gj = B() + 500, fg && jg());
      }
      function Dk(a, b) {
        var c = a.callbackNode;
        wc(a, b);
        var d = uc(a, a === Q ? Z : 0);
        if (0 === d) null !== c && bc(c), a.callbackNode = null, a.callbackPriority = 0;
        else if (b = d & -d, a.callbackPriority !== b) {
          null != c && bc(c);
          if (1 === b) 0 === a.tag ? ig(Ek.bind(null, a)) : hg(Ek.bind(null, a)), Jf(function() {
            0 === (K & 6) && jg();
          }), c = null;
          else {
            switch (Dc(d)) {
              case 1:
                c = fc;
                break;
              case 4:
                c = gc;
                break;
              case 16:
                c = hc;
                break;
              case 536870912:
                c = jc;
                break;
              default:
                c = hc;
            }
            c = Fk(c, Gk.bind(null, a));
          }
          a.callbackPriority = b;
          a.callbackNode = c;
        }
      }
      function Gk(a, b) {
        Ak = -1;
        Bk = 0;
        if (0 !== (K & 6)) throw Error(p(327));
        var c = a.callbackNode;
        if (Hk() && a.callbackNode !== c) return null;
        var d = uc(a, a === Q ? Z : 0);
        if (0 === d) return null;
        if (0 !== (d & 30) || 0 !== (d & a.expiredLanes) || b) b = Ik(a, d);
        else {
          b = d;
          var e = K;
          K |= 2;
          var f = Jk();
          if (Q !== a || Z !== b) uk = null, Gj = B() + 500, Kk(a, b);
          do
            try {
              Lk();
              break;
            } catch (h) {
              Mk(a, h);
            }
          while (1);
          $g();
          mk.current = f;
          K = e;
          null !== Y ? b = 0 : (Q = null, Z = 0, b = T);
        }
        if (0 !== b) {
          2 === b && (e = xc(a), 0 !== e && (d = e, b = Nk(a, e)));
          if (1 === b) throw c = pk, Kk(a, 0), Ck(a, d), Dk(a, B()), c;
          if (6 === b) Ck(a, d);
          else {
            e = a.current.alternate;
            if (0 === (d & 30) && !Ok(e) && (b = Ik(a, d), 2 === b && (f = xc(a), 0 !== f && (d = f, b = Nk(a, f))), 1 === b)) throw c = pk, Kk(a, 0), Ck(a, d), Dk(a, B()), c;
            a.finishedWork = e;
            a.finishedLanes = d;
            switch (b) {
              case 0:
              case 1:
                throw Error(p(345));
              case 2:
                Pk(a, tk, uk);
                break;
              case 3:
                Ck(a, d);
                if ((d & 130023424) === d && (b = fk + 500 - B(), 10 < b)) {
                  if (0 !== uc(a, 0)) break;
                  e = a.suspendedLanes;
                  if ((e & d) !== d) {
                    R();
                    a.pingedLanes |= a.suspendedLanes & e;
                    break;
                  }
                  a.timeoutHandle = Ff(Pk.bind(null, a, tk, uk), b);
                  break;
                }
                Pk(a, tk, uk);
                break;
              case 4:
                Ck(a, d);
                if ((d & 4194240) === d) break;
                b = a.eventTimes;
                for (e = -1; 0 < d; ) {
                  var g = 31 - oc(d);
                  f = 1 << g;
                  g = b[g];
                  g > e && (e = g);
                  d &= ~f;
                }
                d = e;
                d = B() - d;
                d = (120 > d ? 120 : 480 > d ? 480 : 1080 > d ? 1080 : 1920 > d ? 1920 : 3e3 > d ? 3e3 : 4320 > d ? 4320 : 1960 * lk(d / 1960)) - d;
                if (10 < d) {
                  a.timeoutHandle = Ff(Pk.bind(null, a, tk, uk), d);
                  break;
                }
                Pk(a, tk, uk);
                break;
              case 5:
                Pk(a, tk, uk);
                break;
              default:
                throw Error(p(329));
            }
          }
        }
        Dk(a, B());
        return a.callbackNode === c ? Gk.bind(null, a) : null;
      }
      function Nk(a, b) {
        var c = sk;
        a.current.memoizedState.isDehydrated && (Kk(a, b).flags |= 256);
        a = Ik(a, b);
        2 !== a && (b = tk, tk = c, null !== b && Fj(b));
        return a;
      }
      function Fj(a) {
        null === tk ? tk = a : tk.push.apply(tk, a);
      }
      function Ok(a) {
        for (var b = a; ; ) {
          if (b.flags & 16384) {
            var c = b.updateQueue;
            if (null !== c && (c = c.stores, null !== c)) for (var d = 0; d < c.length; d++) {
              var e = c[d], f = e.getSnapshot;
              e = e.value;
              try {
                if (!He(f(), e)) return false;
              } catch (g) {
                return false;
              }
            }
          }
          c = b.child;
          if (b.subtreeFlags & 16384 && null !== c) c.return = b, b = c;
          else {
            if (b === a) break;
            for (; null === b.sibling; ) {
              if (null === b.return || b.return === a) return true;
              b = b.return;
            }
            b.sibling.return = b.return;
            b = b.sibling;
          }
        }
        return true;
      }
      function Ck(a, b) {
        b &= ~rk;
        b &= ~qk;
        a.suspendedLanes |= b;
        a.pingedLanes &= ~b;
        for (a = a.expirationTimes; 0 < b; ) {
          var c = 31 - oc(b), d = 1 << c;
          a[c] = -1;
          b &= ~d;
        }
      }
      function Ek(a) {
        if (0 !== (K & 6)) throw Error(p(327));
        Hk();
        var b = uc(a, 0);
        if (0 === (b & 1)) return Dk(a, B()), null;
        var c = Ik(a, b);
        if (0 !== a.tag && 2 === c) {
          var d = xc(a);
          0 !== d && (b = d, c = Nk(a, d));
        }
        if (1 === c) throw c = pk, Kk(a, 0), Ck(a, b), Dk(a, B()), c;
        if (6 === c) throw Error(p(345));
        a.finishedWork = a.current.alternate;
        a.finishedLanes = b;
        Pk(a, tk, uk);
        Dk(a, B());
        return null;
      }
      function Qk(a, b) {
        var c = K;
        K |= 1;
        try {
          return a(b);
        } finally {
          K = c, 0 === K && (Gj = B() + 500, fg && jg());
        }
      }
      function Rk(a) {
        null !== wk && 0 === wk.tag && 0 === (K & 6) && Hk();
        var b = K;
        K |= 1;
        var c = ok.transition, d = C;
        try {
          if (ok.transition = null, C = 1, a) return a();
        } finally {
          C = d, ok.transition = c, K = b, 0 === (K & 6) && jg();
        }
      }
      function Hj() {
        fj = ej.current;
        E(ej);
      }
      function Kk(a, b) {
        a.finishedWork = null;
        a.finishedLanes = 0;
        var c = a.timeoutHandle;
        -1 !== c && (a.timeoutHandle = -1, Gf(c));
        if (null !== Y) for (c = Y.return; null !== c; ) {
          var d = c;
          wg(d);
          switch (d.tag) {
            case 1:
              d = d.type.childContextTypes;
              null !== d && void 0 !== d && $f();
              break;
            case 3:
              zh();
              E(Wf);
              E(H);
              Eh();
              break;
            case 5:
              Bh(d);
              break;
            case 4:
              zh();
              break;
            case 13:
              E(L);
              break;
            case 19:
              E(L);
              break;
            case 10:
              ah(d.type._context);
              break;
            case 22:
            case 23:
              Hj();
          }
          c = c.return;
        }
        Q = a;
        Y = a = Pg(a.current, null);
        Z = fj = b;
        T = 0;
        pk = null;
        rk = qk = rh = 0;
        tk = sk = null;
        if (null !== fh) {
          for (b = 0; b < fh.length; b++) if (c = fh[b], d = c.interleaved, null !== d) {
            c.interleaved = null;
            var e = d.next, f = c.pending;
            if (null !== f) {
              var g = f.next;
              f.next = e;
              d.next = g;
            }
            c.pending = d;
          }
          fh = null;
        }
        return a;
      }
      function Mk(a, b) {
        do {
          var c = Y;
          try {
            $g();
            Fh.current = Rh;
            if (Ih) {
              for (var d = M.memoizedState; null !== d; ) {
                var e = d.queue;
                null !== e && (e.pending = null);
                d = d.next;
              }
              Ih = false;
            }
            Hh = 0;
            O = N = M = null;
            Jh = false;
            Kh = 0;
            nk.current = null;
            if (null === c || null === c.return) {
              T = 1;
              pk = b;
              Y = null;
              break;
            }
            a: {
              var f = a, g = c.return, h = c, k = b;
              b = Z;
              h.flags |= 32768;
              if (null !== k && "object" === typeof k && "function" === typeof k.then) {
                var l = k, m = h, q = m.tag;
                if (0 === (m.mode & 1) && (0 === q || 11 === q || 15 === q)) {
                  var r = m.alternate;
                  r ? (m.updateQueue = r.updateQueue, m.memoizedState = r.memoizedState, m.lanes = r.lanes) : (m.updateQueue = null, m.memoizedState = null);
                }
                var y = Ui(g);
                if (null !== y) {
                  y.flags &= -257;
                  Vi(y, g, h, f, b);
                  y.mode & 1 && Si(f, l, b);
                  b = y;
                  k = l;
                  var n = b.updateQueue;
                  if (null === n) {
                    var t = /* @__PURE__ */ new Set();
                    t.add(k);
                    b.updateQueue = t;
                  } else n.add(k);
                  break a;
                } else {
                  if (0 === (b & 1)) {
                    Si(f, l, b);
                    tj();
                    break a;
                  }
                  k = Error(p(426));
                }
              } else if (I && h.mode & 1) {
                var J = Ui(g);
                if (null !== J) {
                  0 === (J.flags & 65536) && (J.flags |= 256);
                  Vi(J, g, h, f, b);
                  Jg(Ji(k, h));
                  break a;
                }
              }
              f = k = Ji(k, h);
              4 !== T && (T = 2);
              null === sk ? sk = [f] : sk.push(f);
              f = g;
              do {
                switch (f.tag) {
                  case 3:
                    f.flags |= 65536;
                    b &= -b;
                    f.lanes |= b;
                    var x = Ni(f, k, b);
                    ph(f, x);
                    break a;
                  case 1:
                    h = k;
                    var w = f.type, u = f.stateNode;
                    if (0 === (f.flags & 128) && ("function" === typeof w.getDerivedStateFromError || null !== u && "function" === typeof u.componentDidCatch && (null === Ri || !Ri.has(u)))) {
                      f.flags |= 65536;
                      b &= -b;
                      f.lanes |= b;
                      var F = Qi(f, h, b);
                      ph(f, F);
                      break a;
                    }
                }
                f = f.return;
              } while (null !== f);
            }
            Sk(c);
          } catch (na) {
            b = na;
            Y === c && null !== c && (Y = c = c.return);
            continue;
          }
          break;
        } while (1);
      }
      function Jk() {
        var a = mk.current;
        mk.current = Rh;
        return null === a ? Rh : a;
      }
      function tj() {
        if (0 === T || 3 === T || 2 === T) T = 4;
        null === Q || 0 === (rh & 268435455) && 0 === (qk & 268435455) || Ck(Q, Z);
      }
      function Ik(a, b) {
        var c = K;
        K |= 2;
        var d = Jk();
        if (Q !== a || Z !== b) uk = null, Kk(a, b);
        do
          try {
            Tk();
            break;
          } catch (e) {
            Mk(a, e);
          }
        while (1);
        $g();
        K = c;
        mk.current = d;
        if (null !== Y) throw Error(p(261));
        Q = null;
        Z = 0;
        return T;
      }
      function Tk() {
        for (; null !== Y; ) Uk(Y);
      }
      function Lk() {
        for (; null !== Y && !cc(); ) Uk(Y);
      }
      function Uk(a) {
        var b = Vk(a.alternate, a, fj);
        a.memoizedProps = a.pendingProps;
        null === b ? Sk(a) : Y = b;
        nk.current = null;
      }
      function Sk(a) {
        var b = a;
        do {
          var c = b.alternate;
          a = b.return;
          if (0 === (b.flags & 32768)) {
            if (c = Ej(c, b, fj), null !== c) {
              Y = c;
              return;
            }
          } else {
            c = Ij(c, b);
            if (null !== c) {
              c.flags &= 32767;
              Y = c;
              return;
            }
            if (null !== a) a.flags |= 32768, a.subtreeFlags = 0, a.deletions = null;
            else {
              T = 6;
              Y = null;
              return;
            }
          }
          b = b.sibling;
          if (null !== b) {
            Y = b;
            return;
          }
          Y = b = a;
        } while (null !== b);
        0 === T && (T = 5);
      }
      function Pk(a, b, c) {
        var d = C, e = ok.transition;
        try {
          ok.transition = null, C = 1, Wk(a, b, c, d);
        } finally {
          ok.transition = e, C = d;
        }
        return null;
      }
      function Wk(a, b, c, d) {
        do
          Hk();
        while (null !== wk);
        if (0 !== (K & 6)) throw Error(p(327));
        c = a.finishedWork;
        var e = a.finishedLanes;
        if (null === c) return null;
        a.finishedWork = null;
        a.finishedLanes = 0;
        if (c === a.current) throw Error(p(177));
        a.callbackNode = null;
        a.callbackPriority = 0;
        var f = c.lanes | c.childLanes;
        Bc(a, f);
        a === Q && (Y = Q = null, Z = 0);
        0 === (c.subtreeFlags & 2064) && 0 === (c.flags & 2064) || vk || (vk = true, Fk(hc, function() {
          Hk();
          return null;
        }));
        f = 0 !== (c.flags & 15990);
        if (0 !== (c.subtreeFlags & 15990) || f) {
          f = ok.transition;
          ok.transition = null;
          var g = C;
          C = 1;
          var h = K;
          K |= 4;
          nk.current = null;
          Oj(a, c);
          dk(c, a);
          Oe(Df);
          dd = !!Cf;
          Df = Cf = null;
          a.current = c;
          hk(c, a, e);
          dc();
          K = h;
          C = g;
          ok.transition = f;
        } else a.current = c;
        vk && (vk = false, wk = a, xk = e);
        f = a.pendingLanes;
        0 === f && (Ri = null);
        mc(c.stateNode, d);
        Dk(a, B());
        if (null !== b) for (d = a.onRecoverableError, c = 0; c < b.length; c++) e = b[c], d(e.value, { componentStack: e.stack, digest: e.digest });
        if (Oi) throw Oi = false, a = Pi, Pi = null, a;
        0 !== (xk & 1) && 0 !== a.tag && Hk();
        f = a.pendingLanes;
        0 !== (f & 1) ? a === zk ? yk++ : (yk = 0, zk = a) : yk = 0;
        jg();
        return null;
      }
      function Hk() {
        if (null !== wk) {
          var a = Dc(xk), b = ok.transition, c = C;
          try {
            ok.transition = null;
            C = 16 > a ? 16 : a;
            if (null === wk) var d = false;
            else {
              a = wk;
              wk = null;
              xk = 0;
              if (0 !== (K & 6)) throw Error(p(331));
              var e = K;
              K |= 4;
              for (V = a.current; null !== V; ) {
                var f = V, g = f.child;
                if (0 !== (V.flags & 16)) {
                  var h = f.deletions;
                  if (null !== h) {
                    for (var k = 0; k < h.length; k++) {
                      var l = h[k];
                      for (V = l; null !== V; ) {
                        var m = V;
                        switch (m.tag) {
                          case 0:
                          case 11:
                          case 15:
                            Pj(8, m, f);
                        }
                        var q = m.child;
                        if (null !== q) q.return = m, V = q;
                        else for (; null !== V; ) {
                          m = V;
                          var r = m.sibling, y = m.return;
                          Sj(m);
                          if (m === l) {
                            V = null;
                            break;
                          }
                          if (null !== r) {
                            r.return = y;
                            V = r;
                            break;
                          }
                          V = y;
                        }
                      }
                    }
                    var n = f.alternate;
                    if (null !== n) {
                      var t = n.child;
                      if (null !== t) {
                        n.child = null;
                        do {
                          var J = t.sibling;
                          t.sibling = null;
                          t = J;
                        } while (null !== t);
                      }
                    }
                    V = f;
                  }
                }
                if (0 !== (f.subtreeFlags & 2064) && null !== g) g.return = f, V = g;
                else b: for (; null !== V; ) {
                  f = V;
                  if (0 !== (f.flags & 2048)) switch (f.tag) {
                    case 0:
                    case 11:
                    case 15:
                      Pj(9, f, f.return);
                  }
                  var x = f.sibling;
                  if (null !== x) {
                    x.return = f.return;
                    V = x;
                    break b;
                  }
                  V = f.return;
                }
              }
              var w = a.current;
              for (V = w; null !== V; ) {
                g = V;
                var u = g.child;
                if (0 !== (g.subtreeFlags & 2064) && null !== u) u.return = g, V = u;
                else b: for (g = w; null !== V; ) {
                  h = V;
                  if (0 !== (h.flags & 2048)) try {
                    switch (h.tag) {
                      case 0:
                      case 11:
                      case 15:
                        Qj(9, h);
                    }
                  } catch (na) {
                    W(h, h.return, na);
                  }
                  if (h === g) {
                    V = null;
                    break b;
                  }
                  var F = h.sibling;
                  if (null !== F) {
                    F.return = h.return;
                    V = F;
                    break b;
                  }
                  V = h.return;
                }
              }
              K = e;
              jg();
              if (lc && "function" === typeof lc.onPostCommitFiberRoot) try {
                lc.onPostCommitFiberRoot(kc, a);
              } catch (na) {
              }
              d = true;
            }
            return d;
          } finally {
            C = c, ok.transition = b;
          }
        }
        return false;
      }
      function Xk(a, b, c) {
        b = Ji(c, b);
        b = Ni(a, b, 1);
        a = nh(a, b, 1);
        b = R();
        null !== a && (Ac(a, 1, b), Dk(a, b));
      }
      function W(a, b, c) {
        if (3 === a.tag) Xk(a, a, c);
        else for (; null !== b; ) {
          if (3 === b.tag) {
            Xk(b, a, c);
            break;
          } else if (1 === b.tag) {
            var d = b.stateNode;
            if ("function" === typeof b.type.getDerivedStateFromError || "function" === typeof d.componentDidCatch && (null === Ri || !Ri.has(d))) {
              a = Ji(c, a);
              a = Qi(b, a, 1);
              b = nh(b, a, 1);
              a = R();
              null !== b && (Ac(b, 1, a), Dk(b, a));
              break;
            }
          }
          b = b.return;
        }
      }
      function Ti(a, b, c) {
        var d = a.pingCache;
        null !== d && d.delete(b);
        b = R();
        a.pingedLanes |= a.suspendedLanes & c;
        Q === a && (Z & c) === c && (4 === T || 3 === T && (Z & 130023424) === Z && 500 > B() - fk ? Kk(a, 0) : rk |= c);
        Dk(a, b);
      }
      function Yk(a, b) {
        0 === b && (0 === (a.mode & 1) ? b = 1 : (b = sc, sc <<= 1, 0 === (sc & 130023424) && (sc = 4194304)));
        var c = R();
        a = ih(a, b);
        null !== a && (Ac(a, b, c), Dk(a, c));
      }
      function uj(a) {
        var b = a.memoizedState, c = 0;
        null !== b && (c = b.retryLane);
        Yk(a, c);
      }
      function bk(a, b) {
        var c = 0;
        switch (a.tag) {
          case 13:
            var d = a.stateNode;
            var e = a.memoizedState;
            null !== e && (c = e.retryLane);
            break;
          case 19:
            d = a.stateNode;
            break;
          default:
            throw Error(p(314));
        }
        null !== d && d.delete(b);
        Yk(a, c);
      }
      var Vk;
      Vk = function(a, b, c) {
        if (null !== a) if (a.memoizedProps !== b.pendingProps || Wf.current) dh = true;
        else {
          if (0 === (a.lanes & c) && 0 === (b.flags & 128)) return dh = false, yj(a, b, c);
          dh = 0 !== (a.flags & 131072) ? true : false;
        }
        else dh = false, I && 0 !== (b.flags & 1048576) && ug(b, ng, b.index);
        b.lanes = 0;
        switch (b.tag) {
          case 2:
            var d = b.type;
            ij(a, b);
            a = b.pendingProps;
            var e = Yf(b, H.current);
            ch(b, c);
            e = Nh(null, b, d, a, e, c);
            var f = Sh();
            b.flags |= 1;
            "object" === typeof e && null !== e && "function" === typeof e.render && void 0 === e.$$typeof ? (b.tag = 1, b.memoizedState = null, b.updateQueue = null, Zf(d) ? (f = true, cg(b)) : f = false, b.memoizedState = null !== e.state && void 0 !== e.state ? e.state : null, kh(b), e.updater = Ei, b.stateNode = e, e._reactInternals = b, Ii(b, d, a, c), b = jj(null, b, d, true, f, c)) : (b.tag = 0, I && f && vg(b), Xi(null, b, e, c), b = b.child);
            return b;
          case 16:
            d = b.elementType;
            a: {
              ij(a, b);
              a = b.pendingProps;
              e = d._init;
              d = e(d._payload);
              b.type = d;
              e = b.tag = Zk(d);
              a = Ci(d, a);
              switch (e) {
                case 0:
                  b = cj(null, b, d, a, c);
                  break a;
                case 1:
                  b = hj(null, b, d, a, c);
                  break a;
                case 11:
                  b = Yi(null, b, d, a, c);
                  break a;
                case 14:
                  b = $i(null, b, d, Ci(d.type, a), c);
                  break a;
              }
              throw Error(p(
                306,
                d,
                ""
              ));
            }
            return b;
          case 0:
            return d = b.type, e = b.pendingProps, e = b.elementType === d ? e : Ci(d, e), cj(a, b, d, e, c);
          case 1:
            return d = b.type, e = b.pendingProps, e = b.elementType === d ? e : Ci(d, e), hj(a, b, d, e, c);
          case 3:
            a: {
              kj(b);
              if (null === a) throw Error(p(387));
              d = b.pendingProps;
              f = b.memoizedState;
              e = f.element;
              lh(a, b);
              qh(b, d, null, c);
              var g = b.memoizedState;
              d = g.element;
              if (f.isDehydrated) if (f = { element: d, isDehydrated: false, cache: g.cache, pendingSuspenseBoundaries: g.pendingSuspenseBoundaries, transitions: g.transitions }, b.updateQueue.baseState = f, b.memoizedState = f, b.flags & 256) {
                e = Ji(Error(p(423)), b);
                b = lj(a, b, d, c, e);
                break a;
              } else if (d !== e) {
                e = Ji(Error(p(424)), b);
                b = lj(a, b, d, c, e);
                break a;
              } else for (yg = Lf(b.stateNode.containerInfo.firstChild), xg = b, I = true, zg = null, c = Vg(b, null, d, c), b.child = c; c; ) c.flags = c.flags & -3 | 4096, c = c.sibling;
              else {
                Ig();
                if (d === e) {
                  b = Zi(a, b, c);
                  break a;
                }
                Xi(a, b, d, c);
              }
              b = b.child;
            }
            return b;
          case 5:
            return Ah(b), null === a && Eg(b), d = b.type, e = b.pendingProps, f = null !== a ? a.memoizedProps : null, g = e.children, Ef(d, e) ? g = null : null !== f && Ef(d, f) && (b.flags |= 32), gj(a, b), Xi(a, b, g, c), b.child;
          case 6:
            return null === a && Eg(b), null;
          case 13:
            return oj(a, b, c);
          case 4:
            return yh(b, b.stateNode.containerInfo), d = b.pendingProps, null === a ? b.child = Ug(b, null, d, c) : Xi(a, b, d, c), b.child;
          case 11:
            return d = b.type, e = b.pendingProps, e = b.elementType === d ? e : Ci(d, e), Yi(a, b, d, e, c);
          case 7:
            return Xi(a, b, b.pendingProps, c), b.child;
          case 8:
            return Xi(a, b, b.pendingProps.children, c), b.child;
          case 12:
            return Xi(a, b, b.pendingProps.children, c), b.child;
          case 10:
            a: {
              d = b.type._context;
              e = b.pendingProps;
              f = b.memoizedProps;
              g = e.value;
              G(Wg, d._currentValue);
              d._currentValue = g;
              if (null !== f) if (He(f.value, g)) {
                if (f.children === e.children && !Wf.current) {
                  b = Zi(a, b, c);
                  break a;
                }
              } else for (f = b.child, null !== f && (f.return = b); null !== f; ) {
                var h = f.dependencies;
                if (null !== h) {
                  g = f.child;
                  for (var k = h.firstContext; null !== k; ) {
                    if (k.context === d) {
                      if (1 === f.tag) {
                        k = mh(-1, c & -c);
                        k.tag = 2;
                        var l = f.updateQueue;
                        if (null !== l) {
                          l = l.shared;
                          var m = l.pending;
                          null === m ? k.next = k : (k.next = m.next, m.next = k);
                          l.pending = k;
                        }
                      }
                      f.lanes |= c;
                      k = f.alternate;
                      null !== k && (k.lanes |= c);
                      bh(
                        f.return,
                        c,
                        b
                      );
                      h.lanes |= c;
                      break;
                    }
                    k = k.next;
                  }
                } else if (10 === f.tag) g = f.type === b.type ? null : f.child;
                else if (18 === f.tag) {
                  g = f.return;
                  if (null === g) throw Error(p(341));
                  g.lanes |= c;
                  h = g.alternate;
                  null !== h && (h.lanes |= c);
                  bh(g, c, b);
                  g = f.sibling;
                } else g = f.child;
                if (null !== g) g.return = f;
                else for (g = f; null !== g; ) {
                  if (g === b) {
                    g = null;
                    break;
                  }
                  f = g.sibling;
                  if (null !== f) {
                    f.return = g.return;
                    g = f;
                    break;
                  }
                  g = g.return;
                }
                f = g;
              }
              Xi(a, b, e.children, c);
              b = b.child;
            }
            return b;
          case 9:
            return e = b.type, d = b.pendingProps.children, ch(b, c), e = eh(e), d = d(e), b.flags |= 1, Xi(a, b, d, c), b.child;
          case 14:
            return d = b.type, e = Ci(d, b.pendingProps), e = Ci(d.type, e), $i(a, b, d, e, c);
          case 15:
            return bj(a, b, b.type, b.pendingProps, c);
          case 17:
            return d = b.type, e = b.pendingProps, e = b.elementType === d ? e : Ci(d, e), ij(a, b), b.tag = 1, Zf(d) ? (a = true, cg(b)) : a = false, ch(b, c), Gi(b, d, e), Ii(b, d, e, c), jj(null, b, d, true, a, c);
          case 19:
            return xj(a, b, c);
          case 22:
            return dj(a, b, c);
        }
        throw Error(p(156, b.tag));
      };
      function Fk(a, b) {
        return ac(a, b);
      }
      function $k(a, b, c, d) {
        this.tag = a;
        this.key = c;
        this.sibling = this.child = this.return = this.stateNode = this.type = this.elementType = null;
        this.index = 0;
        this.ref = null;
        this.pendingProps = b;
        this.dependencies = this.memoizedState = this.updateQueue = this.memoizedProps = null;
        this.mode = d;
        this.subtreeFlags = this.flags = 0;
        this.deletions = null;
        this.childLanes = this.lanes = 0;
        this.alternate = null;
      }
      function Bg(a, b, c, d) {
        return new $k(a, b, c, d);
      }
      function aj(a) {
        a = a.prototype;
        return !(!a || !a.isReactComponent);
      }
      function Zk(a) {
        if ("function" === typeof a) return aj(a) ? 1 : 0;
        if (void 0 !== a && null !== a) {
          a = a.$$typeof;
          if (a === Da) return 11;
          if (a === Ga) return 14;
        }
        return 2;
      }
      function Pg(a, b) {
        var c = a.alternate;
        null === c ? (c = Bg(a.tag, b, a.key, a.mode), c.elementType = a.elementType, c.type = a.type, c.stateNode = a.stateNode, c.alternate = a, a.alternate = c) : (c.pendingProps = b, c.type = a.type, c.flags = 0, c.subtreeFlags = 0, c.deletions = null);
        c.flags = a.flags & 14680064;
        c.childLanes = a.childLanes;
        c.lanes = a.lanes;
        c.child = a.child;
        c.memoizedProps = a.memoizedProps;
        c.memoizedState = a.memoizedState;
        c.updateQueue = a.updateQueue;
        b = a.dependencies;
        c.dependencies = null === b ? null : { lanes: b.lanes, firstContext: b.firstContext };
        c.sibling = a.sibling;
        c.index = a.index;
        c.ref = a.ref;
        return c;
      }
      function Rg(a, b, c, d, e, f) {
        var g = 2;
        d = a;
        if ("function" === typeof a) aj(a) && (g = 1);
        else if ("string" === typeof a) g = 5;
        else a: switch (a) {
          case ya:
            return Tg(c.children, e, f, b);
          case za:
            g = 8;
            e |= 8;
            break;
          case Aa:
            return a = Bg(12, c, b, e | 2), a.elementType = Aa, a.lanes = f, a;
          case Ea:
            return a = Bg(13, c, b, e), a.elementType = Ea, a.lanes = f, a;
          case Fa:
            return a = Bg(19, c, b, e), a.elementType = Fa, a.lanes = f, a;
          case Ia:
            return pj(c, e, f, b);
          default:
            if ("object" === typeof a && null !== a) switch (a.$$typeof) {
              case Ba:
                g = 10;
                break a;
              case Ca:
                g = 9;
                break a;
              case Da:
                g = 11;
                break a;
              case Ga:
                g = 14;
                break a;
              case Ha:
                g = 16;
                d = null;
                break a;
            }
            throw Error(p(130, null == a ? a : typeof a, ""));
        }
        b = Bg(g, c, b, e);
        b.elementType = a;
        b.type = d;
        b.lanes = f;
        return b;
      }
      function Tg(a, b, c, d) {
        a = Bg(7, a, d, b);
        a.lanes = c;
        return a;
      }
      function pj(a, b, c, d) {
        a = Bg(22, a, d, b);
        a.elementType = Ia;
        a.lanes = c;
        a.stateNode = { isHidden: false };
        return a;
      }
      function Qg(a, b, c) {
        a = Bg(6, a, null, b);
        a.lanes = c;
        return a;
      }
      function Sg(a, b, c) {
        b = Bg(4, null !== a.children ? a.children : [], a.key, b);
        b.lanes = c;
        b.stateNode = { containerInfo: a.containerInfo, pendingChildren: null, implementation: a.implementation };
        return b;
      }
      function al(a, b, c, d, e) {
        this.tag = b;
        this.containerInfo = a;
        this.finishedWork = this.pingCache = this.current = this.pendingChildren = null;
        this.timeoutHandle = -1;
        this.callbackNode = this.pendingContext = this.context = null;
        this.callbackPriority = 0;
        this.eventTimes = zc(0);
        this.expirationTimes = zc(-1);
        this.entangledLanes = this.finishedLanes = this.mutableReadLanes = this.expiredLanes = this.pingedLanes = this.suspendedLanes = this.pendingLanes = 0;
        this.entanglements = zc(0);
        this.identifierPrefix = d;
        this.onRecoverableError = e;
        this.mutableSourceEagerHydrationData = null;
      }
      function bl(a, b, c, d, e, f, g, h, k) {
        a = new al(a, b, c, h, k);
        1 === b ? (b = 1, true === f && (b |= 8)) : b = 0;
        f = Bg(3, null, null, b);
        a.current = f;
        f.stateNode = a;
        f.memoizedState = { element: d, isDehydrated: c, cache: null, transitions: null, pendingSuspenseBoundaries: null };
        kh(f);
        return a;
      }
      function cl(a, b, c) {
        var d = 3 < arguments.length && void 0 !== arguments[3] ? arguments[3] : null;
        return { $$typeof: wa, key: null == d ? null : "" + d, children: a, containerInfo: b, implementation: c };
      }
      function dl(a) {
        if (!a) return Vf;
        a = a._reactInternals;
        a: {
          if (Vb(a) !== a || 1 !== a.tag) throw Error(p(170));
          var b = a;
          do {
            switch (b.tag) {
              case 3:
                b = b.stateNode.context;
                break a;
              case 1:
                if (Zf(b.type)) {
                  b = b.stateNode.__reactInternalMemoizedMergedChildContext;
                  break a;
                }
            }
            b = b.return;
          } while (null !== b);
          throw Error(p(171));
        }
        if (1 === a.tag) {
          var c = a.type;
          if (Zf(c)) return bg(a, c, b);
        }
        return b;
      }
      function el(a, b, c, d, e, f, g, h, k) {
        a = bl(c, d, true, a, e, f, g, h, k);
        a.context = dl(null);
        c = a.current;
        d = R();
        e = yi(c);
        f = mh(d, e);
        f.callback = void 0 !== b && null !== b ? b : null;
        nh(c, f, e);
        a.current.lanes = e;
        Ac(a, e, d);
        Dk(a, d);
        return a;
      }
      function fl(a, b, c, d) {
        var e = b.current, f = R(), g = yi(e);
        c = dl(c);
        null === b.context ? b.context = c : b.pendingContext = c;
        b = mh(f, g);
        b.payload = { element: a };
        d = void 0 === d ? null : d;
        null !== d && (b.callback = d);
        a = nh(e, b, g);
        null !== a && (gi(a, e, g, f), oh(a, e, g));
        return g;
      }
      function gl(a) {
        a = a.current;
        if (!a.child) return null;
        switch (a.child.tag) {
          case 5:
            return a.child.stateNode;
          default:
            return a.child.stateNode;
        }
      }
      function hl(a, b) {
        a = a.memoizedState;
        if (null !== a && null !== a.dehydrated) {
          var c = a.retryLane;
          a.retryLane = 0 !== c && c < b ? c : b;
        }
      }
      function il(a, b) {
        hl(a, b);
        (a = a.alternate) && hl(a, b);
      }
      function jl() {
        return null;
      }
      var kl = "function" === typeof reportError ? reportError : function(a) {
        console.error(a);
      };
      function ll(a) {
        this._internalRoot = a;
      }
      ml.prototype.render = ll.prototype.render = function(a) {
        var b = this._internalRoot;
        if (null === b) throw Error(p(409));
        fl(a, b, null, null);
      };
      ml.prototype.unmount = ll.prototype.unmount = function() {
        var a = this._internalRoot;
        if (null !== a) {
          this._internalRoot = null;
          var b = a.containerInfo;
          Rk(function() {
            fl(null, a, null, null);
          });
          b[uf] = null;
        }
      };
      function ml(a) {
        this._internalRoot = a;
      }
      ml.prototype.unstable_scheduleHydration = function(a) {
        if (a) {
          var b = Hc();
          a = { blockedOn: null, target: a, priority: b };
          for (var c = 0; c < Qc.length && 0 !== b && b < Qc[c].priority; c++) ;
          Qc.splice(c, 0, a);
          0 === c && Vc(a);
        }
      };
      function nl(a) {
        return !(!a || 1 !== a.nodeType && 9 !== a.nodeType && 11 !== a.nodeType);
      }
      function ol(a) {
        return !(!a || 1 !== a.nodeType && 9 !== a.nodeType && 11 !== a.nodeType && (8 !== a.nodeType || " react-mount-point-unstable " !== a.nodeValue));
      }
      function pl() {
      }
      function ql(a, b, c, d, e) {
        if (e) {
          if ("function" === typeof d) {
            var f = d;
            d = function() {
              var a2 = gl(g);
              f.call(a2);
            };
          }
          var g = el(b, d, a, 0, null, false, false, "", pl);
          a._reactRootContainer = g;
          a[uf] = g.current;
          sf(8 === a.nodeType ? a.parentNode : a);
          Rk();
          return g;
        }
        for (; e = a.lastChild; ) a.removeChild(e);
        if ("function" === typeof d) {
          var h = d;
          d = function() {
            var a2 = gl(k);
            h.call(a2);
          };
        }
        var k = bl(a, 0, false, null, null, false, false, "", pl);
        a._reactRootContainer = k;
        a[uf] = k.current;
        sf(8 === a.nodeType ? a.parentNode : a);
        Rk(function() {
          fl(b, k, c, d);
        });
        return k;
      }
      function rl(a, b, c, d, e) {
        var f = c._reactRootContainer;
        if (f) {
          var g = f;
          if ("function" === typeof e) {
            var h = e;
            e = function() {
              var a2 = gl(g);
              h.call(a2);
            };
          }
          fl(b, g, a, e);
        } else g = ql(c, b, a, e, d);
        return gl(g);
      }
      Ec = function(a) {
        switch (a.tag) {
          case 3:
            var b = a.stateNode;
            if (b.current.memoizedState.isDehydrated) {
              var c = tc(b.pendingLanes);
              0 !== c && (Cc(b, c | 1), Dk(b, B()), 0 === (K & 6) && (Gj = B() + 500, jg()));
            }
            break;
          case 13:
            Rk(function() {
              var b2 = ih(a, 1);
              if (null !== b2) {
                var c2 = R();
                gi(b2, a, 1, c2);
              }
            }), il(a, 1);
        }
      };
      Fc = function(a) {
        if (13 === a.tag) {
          var b = ih(a, 134217728);
          if (null !== b) {
            var c = R();
            gi(b, a, 134217728, c);
          }
          il(a, 134217728);
        }
      };
      Gc = function(a) {
        if (13 === a.tag) {
          var b = yi(a), c = ih(a, b);
          if (null !== c) {
            var d = R();
            gi(c, a, b, d);
          }
          il(a, b);
        }
      };
      Hc = function() {
        return C;
      };
      Ic = function(a, b) {
        var c = C;
        try {
          return C = a, b();
        } finally {
          C = c;
        }
      };
      yb = function(a, b, c) {
        switch (b) {
          case "input":
            bb(a, c);
            b = c.name;
            if ("radio" === c.type && null != b) {
              for (c = a; c.parentNode; ) c = c.parentNode;
              c = c.querySelectorAll("input[name=" + JSON.stringify("" + b) + '][type="radio"]');
              for (b = 0; b < c.length; b++) {
                var d = c[b];
                if (d !== a && d.form === a.form) {
                  var e = Db(d);
                  if (!e) throw Error(p(90));
                  Wa(d);
                  bb(d, e);
                }
              }
            }
            break;
          case "textarea":
            ib(a, c);
            break;
          case "select":
            b = c.value, null != b && fb(a, !!c.multiple, b, false);
        }
      };
      Gb = Qk;
      Hb = Rk;
      var sl = { usingClientEntryPoint: false, Events: [Cb, ue, Db, Eb, Fb, Qk] };
      var tl = { findFiberByHostInstance: Wc, bundleType: 0, version: "18.3.1", rendererPackageName: "react-dom" };
      var ul = { bundleType: tl.bundleType, version: tl.version, rendererPackageName: tl.rendererPackageName, rendererConfig: tl.rendererConfig, overrideHookState: null, overrideHookStateDeletePath: null, overrideHookStateRenamePath: null, overrideProps: null, overridePropsDeletePath: null, overridePropsRenamePath: null, setErrorHandler: null, setSuspenseHandler: null, scheduleUpdate: null, currentDispatcherRef: ua.ReactCurrentDispatcher, findHostInstanceByFiber: function(a) {
        a = Zb(a);
        return null === a ? null : a.stateNode;
      }, findFiberByHostInstance: tl.findFiberByHostInstance || jl, findHostInstancesForRefresh: null, scheduleRefresh: null, scheduleRoot: null, setRefreshHandler: null, getCurrentFiber: null, reconcilerVersion: "18.3.1-next-f1338f8080-20240426" };
      if ("undefined" !== typeof __REACT_DEVTOOLS_GLOBAL_HOOK__) {
        vl = __REACT_DEVTOOLS_GLOBAL_HOOK__;
        if (!vl.isDisabled && vl.supportsFiber) try {
          kc = vl.inject(ul), lc = vl;
        } catch (a) {
        }
      }
      var vl;
      exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED = sl;
      exports.createPortal = function(a, b) {
        var c = 2 < arguments.length && void 0 !== arguments[2] ? arguments[2] : null;
        if (!nl(b)) throw Error(p(200));
        return cl(a, b, null, c);
      };
      exports.createRoot = function(a, b) {
        if (!nl(a)) throw Error(p(299));
        var c = false, d = "", e = kl;
        null !== b && void 0 !== b && (true === b.unstable_strictMode && (c = true), void 0 !== b.identifierPrefix && (d = b.identifierPrefix), void 0 !== b.onRecoverableError && (e = b.onRecoverableError));
        b = bl(a, 1, false, null, null, c, false, d, e);
        a[uf] = b.current;
        sf(8 === a.nodeType ? a.parentNode : a);
        return new ll(b);
      };
      exports.findDOMNode = function(a) {
        if (null == a) return null;
        if (1 === a.nodeType) return a;
        var b = a._reactInternals;
        if (void 0 === b) {
          if ("function" === typeof a.render) throw Error(p(188));
          a = Object.keys(a).join(",");
          throw Error(p(268, a));
        }
        a = Zb(b);
        a = null === a ? null : a.stateNode;
        return a;
      };
      exports.flushSync = function(a) {
        return Rk(a);
      };
      exports.hydrate = function(a, b, c) {
        if (!ol(b)) throw Error(p(200));
        return rl(null, a, b, true, c);
      };
      exports.hydrateRoot = function(a, b, c) {
        if (!nl(a)) throw Error(p(405));
        var d = null != c && c.hydratedSources || null, e = false, f = "", g = kl;
        null !== c && void 0 !== c && (true === c.unstable_strictMode && (e = true), void 0 !== c.identifierPrefix && (f = c.identifierPrefix), void 0 !== c.onRecoverableError && (g = c.onRecoverableError));
        b = el(b, null, a, 1, null != c ? c : null, e, false, f, g);
        a[uf] = b.current;
        sf(a);
        if (d) for (a = 0; a < d.length; a++) c = d[a], e = c._getVersion, e = e(c._source), null == b.mutableSourceEagerHydrationData ? b.mutableSourceEagerHydrationData = [c, e] : b.mutableSourceEagerHydrationData.push(
          c,
          e
        );
        return new ml(b);
      };
      exports.render = function(a, b, c) {
        if (!ol(b)) throw Error(p(200));
        return rl(null, a, b, false, c);
      };
      exports.unmountComponentAtNode = function(a) {
        if (!ol(a)) throw Error(p(40));
        return a._reactRootContainer ? (Rk(function() {
          rl(null, null, a, false, function() {
            a._reactRootContainer = null;
            a[uf] = null;
          });
        }), true) : false;
      };
      exports.unstable_batchedUpdates = Qk;
      exports.unstable_renderSubtreeIntoContainer = function(a, b, c, d) {
        if (!ol(c)) throw Error(p(200));
        if (null == a || void 0 === a._reactInternals) throw Error(p(38));
        return rl(a, b, c, false, d);
      };
      exports.version = "18.3.1-next-f1338f8080-20240426";
    }
  });

  // node_modules/react-dom/index.js
  var require_react_dom = __commonJS({
    "node_modules/react-dom/index.js"(exports, module) {
      "use strict";
      function checkDCE() {
        if (typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ === "undefined" || typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE !== "function") {
          return;
        }
        if (false) {
          throw new Error("^_^");
        }
        try {
          __REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE(checkDCE);
        } catch (err) {
          console.error(err);
        }
      }
      if (true) {
        checkDCE();
        module.exports = require_react_dom_production_min();
      } else {
        module.exports = null;
      }
    }
  });

  // node_modules/react-dom/client.js
  var require_client = __commonJS({
    "node_modules/react-dom/client.js"(exports) {
      "use strict";
      var m = require_react_dom();
      if (true) {
        exports.createRoot = m.createRoot;
        exports.hydrateRoot = m.hydrateRoot;
      } else {
        i = m.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
        exports.createRoot = function(c, o) {
          i.usingClientEntryPoint = true;
          try {
            return m.createRoot(c, o);
          } finally {
            i.usingClientEntryPoint = false;
          }
        };
        exports.hydrateRoot = function(c, h, o) {
          i.usingClientEntryPoint = true;
          try {
            return m.hydrateRoot(c, h, o);
          } finally {
            i.usingClientEntryPoint = false;
          }
        };
      }
      var i;
    }
  });

  // node_modules/react/cjs/react-jsx-runtime.production.min.js
  var require_react_jsx_runtime_production_min = __commonJS({
    "node_modules/react/cjs/react-jsx-runtime.production.min.js"(exports) {
      "use strict";
      var f = require_react();
      var k = /* @__PURE__ */ Symbol.for("react.element");
      var l = /* @__PURE__ */ Symbol.for("react.fragment");
      var m = Object.prototype.hasOwnProperty;
      var n = f.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner;
      var p = { key: true, ref: true, __self: true, __source: true };
      function q(c, a, g) {
        var b, d = {}, e = null, h = null;
        void 0 !== g && (e = "" + g);
        void 0 !== a.key && (e = "" + a.key);
        void 0 !== a.ref && (h = a.ref);
        for (b in a) m.call(a, b) && !p.hasOwnProperty(b) && (d[b] = a[b]);
        if (c && c.defaultProps) for (b in a = c.defaultProps, a) void 0 === d[b] && (d[b] = a[b]);
        return { $$typeof: k, type: c, key: e, ref: h, props: d, _owner: n.current };
      }
      exports.Fragment = l;
      exports.jsx = q;
      exports.jsxs = q;
    }
  });

  // node_modules/react/jsx-runtime.js
  var require_jsx_runtime = __commonJS({
    "node_modules/react/jsx-runtime.js"(exports, module) {
      "use strict";
      if (true) {
        module.exports = require_react_jsx_runtime_production_min();
      } else {
        module.exports = null;
      }
    }
  });

  // src-ui/main.jsx
  var import_react18 = __toESM(require_react());
  var import_client = __toESM(require_client());
  var import_react_dom2 = __toESM(require_react_dom());

  // src-ui/LogView.jsx
  var import_react17 = __toESM(require_react());

  // src-ui/store.js
  var store_exports = {};
  __export(store_exports, {
    applyLiveDelta: () => applyLiveDelta,
    beginEdit: () => beginEdit,
    bump: () => bump,
    compressingSeq: () => compressingSeq,
    dropPending: () => dropPending,
    dropPendingByText: () => dropPendingByText,
    dropPendingForScreen: () => dropPendingForScreen,
    endEdit: () => endEdit,
    forgetUnlocked: () => forgetUnlocked,
    getEdit: () => getEdit,
    getSnapshot: () => getSnapshot,
    getVersion: () => getVersion,
    getWindowStart: () => getWindowStart,
    isCompressing: () => isCompressing,
    isWindowTouched: () => isWindowTouched,
    notify: () => notify,
    openMap: () => openMap,
    pushNote: () => pushNote,
    pushPendingUser: () => pushPendingUser,
    setCompressing: () => setCompressing,
    setHistory: () => setHistory,
    setLive: () => setLive,
    setPendingRewind: () => setPendingRewind,
    setWindowStart: () => setWindowStart,
    subscribe: () => subscribe,
    unlockSegment: () => unlockSegment,
    unlockedSegs: () => unlockedSegs
  });
  var listeners = /* @__PURE__ */ new Set();
  var version = 0;
  var OPEN_PREFIX_SEP = "\0";
  var openRaw = /* @__PURE__ */ new Map();
  var openMap = {
    get(key) {
      return openRaw.get(screenSid() + OPEN_PREFIX_SEP + String(key));
    },
    has(key) {
      return openRaw.has(screenSid() + OPEN_PREFIX_SEP + String(key));
    },
    set(key, v) {
      openRaw.set(screenSid() + OPEN_PREFIX_SEP + String(key), v);
      return openMap;
    },
    delete(key) {
      return openRaw.delete(screenSid() + OPEN_PREFIX_SEP + String(key));
    },
    /* 清空是「全清」（所有会话）。切会话时**不**调它 —— 别的会话的展开态要留着。 */
    clear() {
      openRaw.clear();
    },
    get size() {
      return openRaw.size;
    }
  };
  function screenSid() {
    return effectiveSid();
  }
  var pendingUser = [];
  var _falseWritePending = null;
  var _falseWriteTimer = 0;
  var _falseWriteSid = "";
  var _falseWritePrevLive = null;
  var _falseWritePrevTurns = 0;
  var _toolRevealTimer = 0;
  var notes = [];
  var _toolsHold = /* @__PURE__ */ new Map();
  var TOOL_REVEAL_MS = 260;
  function _syncToolHold(live) {
    const items = Array.isArray(live?.items) ? live.items : null;
    if (!items) {
      if (!live) _toolsHold.clear();
      return;
    }
    const now = Date.now();
    const alive = /* @__PURE__ */ new Set();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || it.k !== "tool") continue;
      const key = "l-" + i;
      alive.add(key);
      if (!_toolsHold.has(key)) _toolsHold.set(key, now);
    }
    for (const k of _toolsHold.keys()) if (!alive.has(k)) _toolsHold.delete(k);
  }
  function _toolVisible(key, now) {
    const t = _toolsHold.get(key);
    if (t === void 0) return true;
    return now - t >= TOOL_REVEAL_MS;
  }
  function _anyToolHolding(now) {
    for (const t of _toolsHold.values()) if (now - t < TOOL_REVEAL_MS) return true;
    return false;
  }
  var histWin = /* @__PURE__ */ new Map();
  var archUnlocked = /* @__PURE__ */ new Map();
  var compState = /* @__PURE__ */ new Map();
  var _compSeq = 0;
  function setCompressing(sid, on) {
    const _sid = String(sid || "") || effectiveSid();
    if (!_sid) return;
    const cur = compState.get(_sid) || { on: false, timer: 0 };
    if (cur.timer) {
      try {
        clearTimeout(cur.timer);
      } catch (e) {
      }
      cur.timer = 0;
    }
    cur.on = !!on;
    if (on) {
      cur.timer = setTimeout(() => {
        const c = compState.get(_sid);
        if (c && c.on) {
          c.on = false;
          bump();
        }
      }, 12e4);
    }
    compState.set(_sid, cur);
    bump();
  }
  function isCompressing(sid) {
    const c = compState.get(String(sid || "") || effectiveSid());
    return !!(c && c.on);
  }
  function compressingSeq() {
    return _compSeq;
  }
  function unlockedFor(sid) {
    const st = archUnlocked.get(String(sid || ""));
    return st && Array.isArray(st.turns) ? st.turns : [];
  }
  function unlockedSegs(sid) {
    const st = archUnlocked.get(String(sid || ""));
    return st && Array.isArray(st.segs) ? st.segs.slice() : [];
  }
  async function unlockSegment(sid, segId) {
    const _sid = String(sid || "") || effectiveSid();
    const _seg = String(segId || "");
    if (!_sid || !_seg) return { ok: false, error: "\u6CA1\u6709\u53EF\u89E3\u9501\u7684\u6BB5\u53F7" };
    let st = archUnlocked.get(_sid);
    if (!st) {
      st = { segs: [], turns: [], loadingSeg: null };
      archUnlocked.set(_sid, st);
    }
    if (st.segs.includes(_seg) || st.loadingSeg === _seg) return { ok: false, error: "\u8FD9\u4E00\u6BB5\u5DF2\u7ECF\u5728\u770B\u5566" };
    if (st.loadingSeg) return { ok: false, error: "\u6B63\u5728\u62C9\u4E0A\u4E00\u6BB5\uFF0C\u7A0D\u7B49\u4E00\u4E0B" };
    st.loadingSeg = _seg;
    try {
      const r = await fetch("/api/csum-turns?sid=" + encodeURIComponent(_sid) + "&seg=" + encodeURIComponent(_seg)).then((x) => x.json()).catch(() => null);
      if (!r || !r.ok) {
        st.loadingSeg = null;
        return { ok: false, error: r && r.error || "\u62C9\u4E0D\u5230\u8FD9\u4E00\u6BB5\u5B58\u6863" };
      }
      const turns = Array.isArray(r.turns) ? r.turns : [];
      if (!st.segs.includes(_seg)) st.segs.push(_seg);
      st.turns = turns.concat(st.turns);
      st.loadingSeg = null;
      bump();
      return { ok: true, seg: _seg, count: turns.length, structured: r.structured !== false };
    } catch (e) {
      st.loadingSeg = null;
      return { ok: false, error: String(e && e.message || e) };
    }
  }
  function forgetUnlocked(sid) {
    const _sid = String(sid || "") || effectiveSid();
    if (archUnlocked.delete(_sid)) bump();
  }
  var seq = 0;
  var edit = null;
  function beginEdit(key, at, arch) {
    edit = {
      key: String(key || ""),
      at: Number.isFinite(Number(at)) ? Number(at) : null,
      sid: screenSid(),
      arch: arch && arch.segId && Number.isFinite(Number(arch.segLocal)) ? { segId: String(arch.segId), segLocal: Number(arch.segLocal) } : null
    };
    bump();
  }
  function endEdit() {
    if (!edit) return;
    edit = null;
    bump();
  }
  function getEdit() {
    if (!edit) return null;
    return edit.sid === screenSid() ? edit : null;
  }
  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }
  function getVersion() {
    return version;
  }
  var pendingNotify = false;
  function bump() {
    version += 1;
    if (pendingNotify) return;
    pendingNotify = true;
    const fire = () => {
      pendingNotify = false;
      for (const fn of Array.from(listeners)) {
        try {
          fn();
        } catch (e) {
          try {
            console.warn("[log-store] \u8BA2\u9605\u8005\u629B\u9519:", e && e.message ? e.message : e);
          } catch (e2) {
          }
        }
      }
    };
    try {
      queueMicrotask(fire);
    } catch (e) {
      fire();
    }
  }
  function logState() {
    const s = window.__logState;
    if (s && typeof s === "object") return s;
    return { sid: "", turns: [], live: null };
  }
  function effectiveSid() {
    const s = String(logState().sid || "");
    if (s) return s;
    try {
      return String(window.sessionId || "");
    } catch (e) {
      return "";
    }
  }
  function getSnapshot() {
    const st = logState();
    const _sid = String(st.sid || "");
    const _eff = effectiveSid();
    return {
      sid: _sid,
      turns: Array.isArray(st.turns) ? st.turns : [],
      live: st.live || null,
      /* 只画本屏的乐观气泡 —— 别的会话的账不属于这一屏（串消息根治） */
      pendingUser: pendingUser.filter((p) => !p.sid || p.sid === _eff),
      notes,
      windowStart: histWin.get(_eff) || 0,
      /* 【1.1.111】触顶解锁的存档段 turns（本屏的，只画不进上下文；见 unlockedFor） */
      archTurns: (() => {
        try {
          return unlockedFor(_eff);
        } catch {
          return [];
        }
      })(),
      /* 【1.1.111】正在压缩上下文（WorkBuddy 同款提示；灭点在 index.html 的 compressed/done/aborted） */
      compressing: (() => {
        try {
          return isCompressing(_eff);
        } catch {
          return false;
        }
      })()
    };
  }
  var liveCache = /* @__PURE__ */ new Map();
  var LIVE_CACHE_TTL = 4e3;
  var _liveRestoreTimer = 0;
  var _liveRestoreSid = "";
  var _liveRestoreObj = null;
  function applyLiveDelta(sid, ev) {
    try {
      if (!ev || typeof ev !== "object") return false;
      if (ev.type !== "text" && ev.type !== "reasoning") return false;
      if (ev.notice) return false;
      const p = ev.ipt;
      if (!p || !Number.isInteger(p.i) || !Number.isFinite(p.len)) return false;
      const st = logState();
      if (String(st.sid || "") !== String(sid || "")) return false;
      const live = st.live;
      if (!live || live.running !== true) return false;
      const items = Array.isArray(live.items) ? live.items : null;
      if (!items) return false;
      const it = items[p.i];
      if (!it || typeof it.t !== "string") return false;
      const kind = ev.type === "reasoning" ? "think" : "text";
      if (it.k !== kind) return false;
      const add = String(ev.text == null ? "" : ev.text);
      if (it.t.length + add.length !== Number(p.len)) return false;
      if (add) {
        it.t += add;
        writeLive(sid, live);
        bump();
      }
      return true;
    } catch (e) {
      try {
        console.warn("[live-delta] \u589E\u91CF\u843D\u8D26\u51FA\u9519\uFF0C\u9000\u56DE\u5FEB\u7167\uFF1A" + String(e && e.message || e));
      } catch (e2) {
      }
      return false;
    }
  }
  function writeLive(sid, live) {
    const st = logState();
    st.live = live;
    const s = String(sid || "");
    if (!s) return st.live;
    if (st.live) {
      liveCache.set(s, { live: st.live, at: Date.now() });
      if (liveCache.size > 6) {
        let oldestKey = "";
        let oldestAt = Infinity;
        for (const [k, v] of liveCache) {
          if (v.at < oldestAt) {
            oldestAt = v.at;
            oldestKey = k;
          }
        }
        if (oldestKey) liveCache.delete(oldestKey);
      }
    } else {
      liveCache.delete(s);
    }
    return st.live;
  }
  function restoreLiveFor(sid) {
    const s = String(sid || "");
    const hit = liveCache.get(s);
    if (!hit?.live) return null;
    if (hit.live.awaitingHistory === true) return hit.live;
    if (Date.now() - hit.at > LIVE_CACHE_TTL) {
      liveCache.delete(s);
      return null;
    }
    return hit.live.running === false ? null : hit.live;
  }
  function armRestoreCheck(sid, obj) {
    if (_liveRestoreTimer) {
      try {
        clearTimeout(_liveRestoreTimer);
      } catch (e) {
      }
    }
    _liveRestoreSid = String(sid || "");
    _liveRestoreObj = obj;
    _liveRestoreTimer = setTimeout(() => {
      _liveRestoreTimer = 0;
      const st = logState();
      if (String(st.sid || "") !== _liveRestoreSid) return;
      if (st.live !== _liveRestoreObj) return;
      st.live = null;
      liveCache.delete(_liveRestoreSid);
      settleScreenPending(st.turns);
      bump();
    }, 2500);
  }
  function setHistory(sid, turns) {
    const st = logState();
    const _sid = String(sid || "");
    const changedScreen = String(st.sid || "") !== _sid;
    st.sid = _sid;
    st.turns = Array.isArray(turns) ? turns : [];
    if (!changedScreen && st.live && st.live.running !== true) st.live = null;
    if (changedScreen) {
      const _pad = restoreLiveFor(_sid || effectiveSid());
      st.live = _pad;
      if (_pad && !_pad.awaitingHistory) armRestoreCheck(_sid || effectiveSid(), _pad);
    }
    notes = [];
    settleScreenPending(st.turns);
    if (changedScreen) {
      histWin.delete(_sid);
      histTouched.delete(_sid);
      archUnlocked.delete(_sid);
      edit = null;
    }
    bump();
  }
  function isTruncatedPrefix(next, prev) {
    if (!next.length || next.length > prev.length) return false;
    let shorter = next.length < prev.length;
    for (let i = 0; i < next.length; i++) {
      const a = next[i] || {};
      const b = prev[i] || {};
      if (a.k !== b.k || a.id !== b.id) return false;
      const text = String(a.t ?? "");
      const previousText = String(b.t ?? "");
      if (!previousText.startsWith(text)) return false;
      if (text.length < previousText.length) shorter = true;
    }
    return shorter;
  }
  function setLive(sid, live) {
    const st = logState();
    if (String(sid || "") !== String(st.sid || "")) return false;
    if (live !== null && (!live || typeof live.running !== "boolean")) return false;
    const prev = st.live;
    const prevStart = Number(prev?.startedAt) || 0;
    const nextStart = Number(live?.startedAt) || 0;
    const sameTurn = prev?.turnId && live?.turnId ? prev.turnId === live.turnId : prevStart > 0 && prevStart === nextStart;
    if (!sameTurn && prevStart && nextStart && nextStart < prevStart) return false;
    if (sameTurn && prev.running === false && live.running) return false;
    if (sameTurn && live.running && Number.isFinite(prev.nextSince) && Number.isFinite(live.nextSince) && live.nextSince < prev.nextSince) return false;
    const _nowFalse = live?.running === false;
    const _wasRunning = prev?.running === true;
    if (_nowFalse && prev?.turnId && live.turnId && !sameTurn && nextStart <= prevStart) return false;
    if (_nowFalse && !live.awaitingHistory && (_wasRunning || _falseWriteTimer)) {
      _falseWritePending = live;
      if (!_falseWriteTimer) {
        _falseWriteSid = String(sid || "");
        _falseWritePrevLive = st.live;
        _falseWritePrevTurns = Array.isArray(st.turns) ? st.turns.length : 0;
        _falseWriteTimer = setTimeout(_fireFalseWrite, 250);
      }
      return true;
    }
    if (_falseWriteTimer) {
      clearTimeout(_falseWriteTimer);
      _falseWriteTimer = 0;
      _falseWritePending = null;
    }
    const prevItems = prev?.items;
    const nextItems = live?.items;
    if (sameTurn && live.running && Array.isArray(prevItems) && (!Array.isArray(nextItems) || isTruncatedPrefix(nextItems, prevItems))) {
      live = { ...live, items: prevItems };
    }
    if (live?.running && notes.length) notes = [];
    try {
      _syncToolHold(live || null);
    } catch {
    }
    writeLive(sid, live);
    if (!live || _nowFalse) settleScreenPending(st.turns);
    bump();
    try {
      if (_anyToolHolding(Date.now()) && !_toolRevealTimer) {
        _toolRevealTimer = setTimeout(() => {
          _toolRevealTimer = 0;
          try {
            bump();
          } catch {
          }
        }, TOOL_REVEAL_MS + 30);
      }
    } catch {
    }
    return true;
  }
  function _fireFalseWrite() {
    _falseWriteTimer = 0;
    const p = _falseWritePending;
    _falseWritePending = null;
    if (!p) return;
    const st = logState();
    if (_falseWriteSid !== String(st.sid || "")) return;
    if (st.live !== _falseWritePrevLive) return;
    const _len = Array.isArray(st.turns) ? st.turns.length : 0;
    writeLive(_falseWriteSid, _len > _falseWritePrevTurns ? null : p);
    settleScreenPending(st.turns);
    bump();
  }
  function notify() {
    bump();
  }
  function pushPendingUser(o) {
    try {
      window.dispatchEvent(new Event("xiaoyu:user-message"));
    } catch (e) {
    }
    const it = o || {};
    seq += 1;
    const item = {
      id: "p" + seq,
      /**
       * 会话归属：发话那一刻在哪一屏，这句话就是哪家的账。
       *
       * 【2026-11-11 补·sid 取不到会变成跨屏孤儿】
       * 原来只读 LOG_STATE.sid。可它是**异步摆上来**的（setHistory 才写），
       * 而 pushPendingUser 是「按下发送那一刻」同步调的。万一这一刻 sid 还是空串，
       * 这颗气泡就带着 `sid: ''` 进账本，后果两头都坏：
       *   · getSnapshot 的过滤是 `!p.sid || p.sid === 本屏` → 空 sid 在**每一屏**都画出来；
       *   · dropPendingForScreen 的过滤是 `p.sid && p.sid !== 本屏` → 空 sid 永远清不掉。
       * 于是「我在 A 说了一句，切到 B 屏幕上还挂着我那句话，怎么都收不掉」。
       * 兜底读 window.sessionId（index.html:19318 那个 getter，跟 LOG_STATE.sid 同源）。
       */
      sid: effectiveSid(),
      text: String(it.text || ""),
      atts: Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [],
      who: String(it.who || ""),
      tag: String(it.tag || ""),
      rewindId: Number.isFinite(Number(it.rewindId)) ? Number(it.rewindId) : null,
      /**
       * 【2026-11-12 加·记账那一刻历史有多长】
       *
       * 收账（dropLandedPending）原来只在「历史末尾 6 条 / 最后一条 user」里找。
       * 一轮被打断、停止，或者收尾那一路没走 setHistory，这颗气泡就收不掉；
       * 之后每轮合并 `items.concat(pend, live)` 都把它排到清单最末尾 ——
       * 主人看到的就是「我早先发的那句话每轮结束都被重发一遍」，
       * 而它不是真实历史条目，点编辑拿不到合法 at →「这句不能改」。
       * （搭建鱼会话的「搭一个看看」实锤：历史里只有一条，屏幕上却反复出现。）
       *
       * 记下 push 时的历史长度，收账时就能分清：
       *   · 历史里 push 位置**之后**出现了同文 user → 这就是它落盘的那份，收掉；
       *   · push 之后已经又落了 **2 条以上别的 user** → 它那一轮早结束了，
       *     还没对上账的就是孤儿（没落盘也不会再有答案）——收掉，别再阴魂不散。
       */
      pushLen: (() => {
        try {
          const t = logState().turns;
          return Array.isArray(t) ? t.length : 0;
        } catch (e) {
          return 0;
        }
      })(),
      /**
       * 【2026-12-26 加·折叠/压缩之后还能对上账的锚】
       *
       * 主人报「发『继续』后旧消息出现在它上面、历史里有两段一模一样的话、
       * 一轮结束后我发的那两段又跑到最下面」。现场（裙摆鱼，08:19 发继续时触发折叠）：
       * 历史被压成 136 条 / 44 turns，两条乐观气泡都没被抱空掉，kept 里带着
       * 同一个过期的 rewindId，被 buildMerged 拼在清单最末尾画了两遍。
       *
       * 病根：pushLen 是**下标**，压缩一折，下标整体重排（继续从末尾挪到第 4 条），
       * 老的 after(pushLen) 从 44 往后扫永远是空 —— 落盘判不出、孤儿也判不出。
       * 记下入账那一刻的时间，收账时跟 user turn 自己的 ts 对（同一台机器同一个钟）。
       */
      createdAt: Date.now()
    };
    if (notes.length) notes = [];
    pendingUser = pendingUser.concat([item]);
    bump();
    return item.id;
  }
  function setPendingRewind(id, at) {
    const _id = String(id || "");
    if (!_id) return;
    let hit = false;
    pendingUser = pendingUser.map((x) => {
      if (x.id !== _id) return x;
      hit = true;
      return { ...x, rewindId: Number.isFinite(Number(at)) ? Number(at) : x.rewindId };
    });
    if (hit) bump();
  }
  function dropPending(id) {
    const _id = String(id || "");
    if (!_id) return;
    const before = pendingUser.length;
    pendingUser = pendingUser.filter((x) => x.id !== _id);
    if (pendingUser.length !== before) bump();
  }
  function pushNote(text, actions) {
    const t = String(text == null ? "" : text);
    if (!t.trim()) return;
    const acts = Array.isArray(actions) ? actions.filter((a) => a && (a.label || a.onClick)) : null;
    notes = notes.concat([{ id: "n" + (seq += 1), text: t, actions: acts }]);
    if (notes.length > 50) notes = notes.slice(-50);
    bump();
  }
  var histTouched = /* @__PURE__ */ new Set();
  function setWindowStart(sid, start) {
    const _sid = String(sid || "") || effectiveSid();
    const n = Math.max(0, Number(start) || 0);
    histTouched.add(_sid);
    if (histWin.get(_sid) === n) return;
    histWin.set(_sid, n);
    bump();
  }
  function getWindowStart(sid) {
    return histWin.get(String(sid || "")) || 0;
  }
  function isWindowTouched(sid) {
    return histTouched.has(String(sid || ""));
  }
  function norm(s) {
    try {
      return String(window.fixMojibake ? window.fixMojibake(String(s || "")) : String(s || "")).replace(/\s+/g, "");
    } catch (e) {
      return String(s || "").replace(/\s+/g, "");
    }
  }
  function settleScreenPending(turns) {
    const sid = effectiveSid();
    const mine = pendingUser.filter((p) => !p.sid || p.sid === sid);
    const settled = dropLandedPending(mine, turns);
    if (settled !== mine) {
      const keep = new Set(settled);
      pendingUser = pendingUser.filter((p) => p.sid && p.sid !== sid || keep.has(p));
    }
  }
  function dropLandedPending(list, turns) {
    if (!list.length) return list;
    const arr = Array.isArray(turns) ? turns : [];
    const nz = (t) => norm(t && t.text);
    const isSysUserText = (s) => /^〔程序自动插入|^（下面是程序自动生成|^【你派出去的 #|^【有别的会话里的我给你递了话】|^（同机伙伴「/.test(String(s || "").trim());
    const TS_SLACK = 5e3;
    let lastUserText = "";
    for (let i = arr.length - 1; i >= 0; i--) {
      const t = arr[i];
      if (t && t.role === "user" && !isSysUserText(t.text)) {
        lastUserText = nz(t);
        break;
      }
    }
    const texts = arr.slice(-6).map(nz).filter(Boolean);
    const userAfter = (pushLen) => {
      const out = [];
      for (let i = Math.max(0, pushLen | 0); i < arr.length; i++) {
        const t = arr[i];
        if (t && t.role === "user") out.push(nz(t));
      }
      return out;
    };
    const keep = list.filter((p) => {
      const n = norm(p.text);
      if (!n) return false;
      try {
        const st = logState();
        const lv = st && st.live;
        const turnEnded = !lv || lv.running === false || lv.done === true;
        if (turnEnded && arr.length) {
          let _lastUserIdx = -1;
          for (let i = arr.length - 1; i >= 0; i--) {
            if (arr[i] && arr[i].role === "user") {
              _lastUserIdx = i;
              break;
            }
          }
          let _hasReply = false;
          for (let i = Math.max(0, _lastUserIdx + 1); i < arr.length; i++) {
            const t = arr[i];
            if (t && t.role === "assistant" && !t.sysNote && norm(t.text)) {
              _hasReply = true;
              break;
            }
          }
          if (_hasReply && Date.now() - (Number(p.createdAt) || 0) > 3e3) return false;
        }
      } catch {
      }
      const createdAt = Number(p.createdAt);
      if (Number.isFinite(createdAt) && createdAt > 0) {
        let hit = false;
        let newer = false;
        let anyTs = false;
        for (let i = 0; i < arr.length; i++) {
          const t = arr[i];
          if (!t || t.role !== "user" || isSysUserText(t.text)) continue;
          const tt = nz(t);
          const tts = Number(t.ts);
          const hasTs = Number.isFinite(tts) && tts > 0;
          if (!hasTs) continue;
          anyTs = true;
          if (tt && (tt === n || tt.endsWith(n) || n.endsWith(tt)) && tts >= createdAt - TS_SLACK) {
            hit = true;
            break;
          }
          if (tts >= createdAt + TS_SLACK) newer = true;
        }
        if (anyTs && (hit || newer)) return false;
        if (anyTs && !hit && !newer) {
          try {
            const _stT = logState();
            const _lvT = _stT && _stT.live;
            const _endedT = _lvT && (_lvT.running === false || _lvT.done === true) && _lvT.awaitingHistory !== true;
            if (!_endedT) return true;
          } catch {
            return true;
          }
        }
      }
      try {
        const _st2 = logState();
        const _lv2 = _st2 && _st2.live;
        const _ended2 = _lv2 && (_lv2.running === false || _lv2.done === true) && _lv2.awaitingHistory !== true;
        if (_ended2 && arr.length) {
          const _pl2 = Number(p.pushLen);
          const _from2 = Number.isFinite(_pl2) && _pl2 >= 0 ? _pl2 : 0;
          for (let i = _from2; i < arr.length; i++) {
            const t = arr[i];
            if (!t || t.role !== "user" || isSysUserText(t.text)) continue;
            const tt = nz(t);
            if (tt && (tt === n || tt.endsWith(n) || n.endsWith(tt))) return false;
          }
        }
      } catch {
      }
      if (lastUserText && (lastUserText === n || lastUserText.endsWith(n))) return false;
      if (texts.some((t) => t === n || t.endsWith(n))) return false;
      const pl = Number(p.pushLen);
      if (Number.isFinite(pl) && pl >= 0) {
        const after = userAfter(pl);
        if (after.some((t) => t === n || t.endsWith(n) || n.endsWith(t))) return false;
        const others = after.filter((t) => !(t === n || t.endsWith(n) || n.endsWith(t)));
        if (others.length >= 2) return false;
      }
      return true;
    });
    return keep.length === list.length ? list : keep;
  }
  function dropPendingForScreen() {
    const _sid = effectiveSid();
    const before = pendingUser.length;
    pendingUser = pendingUser.filter((p) => p.sid && p.sid !== _sid);
    const dropped = before - pendingUser.length;
    if (dropped) bump();
    return dropped;
  }
  function dropPendingByText(text) {
    const n = norm(text);
    if (!n) return 0;
    const before = pendingUser.length;
    pendingUser = pendingUser.filter((p) => {
      const pn = norm(p.text);
      if (!pn) return false;
      return !(pn === n || pn.endsWith(n) || n.endsWith(pn));
    });
    const dropped = before - pendingUser.length;
    if (dropped) bump();
    return dropped;
  }
  window.__logStore = {
    bump,
    notify,
    setHistory,
    setLive,
    /* 【2026-11-27】真增量：public/index.html 的 applyLiveDelta 直接调它（唯一实现）。 */
    applyLiveDelta,
    /* 【2026-11-22】「这张工具卡现在能不能出场」——items.js 渲染时问的就是这一句。
     * 判定只在这里做一份，免得两处各写一套阈值。 */
    toolVisible: (key) => _toolVisible(String(key || ""), Date.now()),
    pushPendingUser,
    setPendingRewind,
    dropPending,
    dropPendingForScreen,
    dropPendingByText,
    pushNote,
    setWindowStart,
    getWindowStart,
    isWindowTouched,
    unlockSegment,
    unlockedSegs,
    forgetUnlocked,
    /* 【1.1.111·正在压缩上下文】index.html 的 SSE 在 compressing/compressed 事件上开关这盏灯 */
    setCompressing,
    isCompressing,
    /* 【1.1.111】存档条目被服务端改完（编辑/删除/回退/分支）后前端统一收口：
     * 清本屏解锁账 + 拉盘上最新历史重画（对标 EditArea.refreshHistory 的口径）。
     * 单纯「解锁看过」绝不走这里——只有点回退/删除/编辑/分支才动数据。 */
    refreshAfterArchiveOp: async () => {
      try {
        forgetUnlocked(effectiveSid());
      } catch {
      }
      try {
        const sid = effectiveSid();
        const r = await fetch("/api/sessions/select", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: sid })
        }).then((x) => x.json()).catch(() => null);
        if (r && r.session && Array.isArray(r.session.turns) && typeof window.renderTurns === "function" && String(effectiveSid()) === sid) {
          window.turnsInFlight && window.turnsInFlight.delete && window.turnsInFlight.delete(sid);
          window.renderTurns(r.session.turns, { force: true, noCarry: true });
        }
      } catch (e) {
      }
    },
    beginEdit,
    endEdit,
    getEdit
  };
  try {
    window.__xyToolVisible = (key) => _toolVisible(String(key || ""), Date.now());
  } catch {
  }

  // src-ui/items.js
  var WINDOW = 40;
  var FIRST_HUBS = 8;
  var FIRST_SOFT_CAP = 160;
  var FIRST_HARD_CAP = 240;
  var FIRST_USERS = 3;
  function trimTurnsForLive(turns, opts = {}) {
    if (!Array.isArray(turns) || !turns.length) return turns;
    const _byTurn = Number.isInteger(opts && opts.liveTurnIndex) ? opts.liveTurnIndex : -1;
    if (_byTurn >= 0) {
      let boundary = _byTurn;
      const turnId = turns[_byTurn]?.turn;
      while (turns[boundary]?.role === "user" && turns[boundary].turn === turnId && !turns[boundary].steer) {
        boundary += 1;
      }
      const _startedAt2 = Number(opts && opts.startedAt) || 0;
      if (_startedAt2 > 0) {
        let lastOld = boundary - 1;
        for (let i = boundary; i < turns.length; i++) {
          const _t = turns[i];
          if (!_t || _t.turn !== turnId) break;
          if (_t.role !== "assistant") continue;
          const _ts = Number(_t.ts) || 0;
          if (_ts > 0 && _ts < _startedAt2) lastOld = i;
        }
        if (lastOld >= boundary) return turns.slice(0, lastOld + 1);
      }
      return turns.slice(0, boundary);
    }
    if (opts && opts.hasPending && !opts.pendingLanded) return turns;
    const _startedAt = Number(opts && opts.startedAt) || 0;
    for (let i = turns.length - 1; i >= 0; i--) {
      const _t = turns[i];
      if (_t && _t.role === "user") return turns.slice(0, i + 1);
      if (_t && _t.role === "assistant" && _startedAt > 0) {
        const _ts = Number(_t.ts) || 0;
        if (_ts > 0 && _ts < _startedAt) return turns.slice(0, i + 1);
      }
    }
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i] && turns[i].role === "assistant") return turns.slice(0, i).concat(turns.slice(i + 1));
    }
    return turns;
  }
  function isRunning(snap) {
    const lv = snap && snap.live;
    return !!(lv && lv.running !== false);
  }
  function mainAgentName() {
    return "\u5C0F\u9C7C";
  }
  function turnSpeaker() {
    try {
      const n = String(window.__turnSpeakerName || "").trim();
      if (n) return n;
    } catch (e) {
    }
    return "\u5C0F\u9C7C";
  }
  function visibleText(s) {
    return String(s == null ? "" : s).replace(/<\/?(?:thinking|think|reasoning)\s*>/gi, "").replace(/[\u200b\u200c\u200d\u2060\ufeff]/g, "").trim();
  }
  function hasText(s) {
    return visibleText(s).length > 0;
  }
  function numOrNull(v) {
    return Number.isFinite(Number(v)) ? Number(v) : null;
  }
  function isQuietProcessEnabled() {
    try {
      if (globalThis.__xyQuietProcess === true) return true;
      const ls = globalThis.localStorage;
      return Boolean(ls && typeof ls.getItem === "function" && ls.getItem("xy.quietProcess") === "1");
    } catch {
      return false;
    }
  }
  function turnToItems(turn, abs, userChars) {
    const out = [];
    if (!turn || typeof turn !== "object") return out;
    if (turn.note) {
      const _items = [{ kind: "note", key: "t-" + abs + "-note", text: String(turn.text || ""), isLive: false }];
      const _nouts = Array.isArray(turn.out) ? turn.out.filter((f) => f && (f.path || f.key)) : [];
      for (let i = 0; i < _nouts.length; i++) {
        const f = _nouts[i];
        _items.push({
          kind: "file",
          key: "t-" + abs + "-nf" + i,
          name: String(f.name || "\u6587\u4EF6"),
          size: Number(f.size) || 0,
          fkind: String(f.kind || "file"),
          path: String(f.path || ""),
          fkey: String(f.key || ""),
          fsig: String(f.sig || ""),
          dir: "out",
          isLive: false
        });
      }
      const _hasText = String(turn.text || "").replace(/[\s\u3000]/g, "") !== "";
      if (!_hasText && _nouts.length === 0) return [];
      if (!_hasText) return _items.slice(1);
      return _items;
    }
    if (turn.csum) {
      const _ct = String(turn.text || "");
      if (!_ct && !turn.seg) return out;
      out.push({ kind: "csum", key: "t-" + abs + "-csum", text: _ct, seg: String(turn.seg || ""), isLive: false, hasArchive: String(turn.hasArchive || turn.seg || ""), rewindId: numOrNull(turn.rewindId) });
      return out;
    }
    if (turn.archived) {
      if (turn.role === "assistant" && turn.sysNote) return out;
      if (turn.role === "user" && turn.sysNote) return out;
      const akey = "a-" + String(turn.segId || "x") + "-" + Number(turn.segLocal);
      const _common = {
        archived: true,
        segId: String(turn.segId || ""),
        segLocal: Number.isFinite(Number(turn.segLocal)) ? Number(turn.segLocal) : null,
        msgAt: numOrNull(turn.msgAt) != null ? Number(turn.msgAt) : null,
        structured: turn.structured !== false,
        ts: numOrNull(turn.ts),
        isLive: false
      };
      if (turn.role === "user") {
        const who = String(turn.who || "");
        const isMate = Boolean(who) && who !== "\u4E3B\u4EBA";
        out.push({ ..._common, kind: isMate ? "mate" : "user", key: akey, text: String(turn.text || ""), bubbles: hasText(turn.text) ? [String(turn.text || "")] : [], atts: [], who, tag: "", rewindId: null });
        return out;
      }
      if (turn.role === "assistant") {
        const _tools = Array.isArray(turn.tools) ? turn.tools : [];
        const _text = String(turn.text || "");
        const _reasoning = String(turn.reasoning || "");
        if (hasText(_reasoning) && !hasText(_text)) {
          out.push({ kind: "think", key: akey + "-th", text: _reasoning, running: false, isLive: false });
        }
        if (hasText(_text)) {
          out.push({ ..._common, kind: turn.whale ? "mate" : "assistant", key: akey, bubbles: [_text], text: _text, who: String(turn.who || turn.whale || ""), whale: turn.whale || void 0, reasoning: _reasoning, rewindId: null, cont: false });
        }
        for (let _ti = 0; _ti < _tools.length; _ti++) {
          const _t = _tools[_ti] || {};
          if (String(_t.name || "") === "compress") continue;
          out.push({
            kind: "tool",
            key: akey + "-tl" + _ti,
            id: String(_t.id || ""),
            name: String(_t.name || ""),
            args: _t.args,
            /* csum-turns 的 tools 不带 ok（存档投影只给 name/args/output）→ 缺省按已完成画，
             * 只有明确 false 才画失败；绝不当「中断」误导主人。 */
            status: _t.ok === false ? "err" : _t.ok === null ? "stopped" : "ok",
            output: typeof _t.output === "string" || _t.output == null ? String(_t.output ?? "") : (() => {
              try {
                return JSON.stringify(_t.output);
              } catch (e) {
                return String(_t.output);
              }
            })(),
            ms: Number(_t.ms) || 0,
            isLive: false
          });
        }
        return out;
      }
      return out;
    }
    if (turn.role === "system" || turn.context || turn.sysNote) return out;
    const key = "t-" + abs;
    if (turn.role === "user") {
      const who = String(turn.who || "");
      const isMate = Boolean(who) && who !== "\u4E3B\u4EBA";
      const _steer = turn.steer === true;
      const _steerAt = typeof turn.steerAt === "number" && Number.isFinite(turn.steerAt) ? turn.steerAt : null;
      out.push({
        kind: isMate ? "mate" : "user",
        key,
        text: String(turn.text || ""),
        /* 【2026-11-13 修·主人报「切换身份说话时前端消息渲染会有问题」】
         * mate 条目原来只带 text 不带 bubbles —— 而 LogView 把 kind:'mate'
         * 一律交给 MateBubble，它只认 it.bubbles（数组）→ 身份说话的每一条
         * 从历史重画时**正文全丢**（气泡里只剩名字、时间、按钮）。
         * 现在带上 bubbles，跟 say/assistant 条目同一规格。
         * 【注意】这里只能用 turn.text —— 下面那个 const text 在这之后才声明，提前用会 TDZ 炸。 */
        bubbles: hasText(turn.text) ? [String(turn.text || "")] : [],
        atts: Array.isArray(turn.atts) ? turn.atts.filter((a) => a && a.path) : [],
        who,
        tag: _steer ? "\u63D2\u8BDD" : "",
        steer: _steer || void 0,
        steerAt: _steer ? _steerAt : null,
        rewindId: numOrNull(turn.rewindId),
        ts: numOrNull(turn.ts),
        edited: Boolean(turn.edited),
        isLive: false
      });
      return out;
    }
    const reasoning = !turn.whale ? String(turn.reasoning || "") : "";
    const _textEarly = String(turn.text || "");
    const _attachReasoning = hasText(_textEarly) ? reasoning : "";
    if (hasText(reasoning) && !_attachReasoning) {
      out.push({ kind: "think", key: key + "-th", text: reasoning, running: false, isLive: false });
    }
    const tools = Array.isArray(turn.tools) ? turn.tools : [];
    const outs = Array.isArray(turn.out) ? turn.out.filter((f) => f && (f.path || f.key)) : [];
    const text = String(turn.text || "");
    if (turn.whale) {
      if (hasText(text)) {
        out.push({
          kind: "say",
          key,
          who: String(turn.whale),
          spectator: Boolean(turn.spectator),
          bubbles: [text],
          rewindId: numOrNull(turn.rewindId),
          ts: numOrNull(turn.ts),
          edited: Boolean(turn.edited),
          cont: false
        });
      }
    } else if (hasText(text) || outs.length) {
      if ((turn._process === true || turn.process === true) && isQuietProcessEnabled()) {
      } else if (hasText(text)) {
        out.push({
          kind: "assistant",
          key,
          who: String(turn.who || "").trim() || mainAgentName(),
          /* 【2026-11-25 修·只发文件、没说话的轮次也长出空气泡】
           * 这个分支的入口判据是 `hasText(text) || outs.length` —— 可下面这里
           * 又按 `hasText(text)` 决定 bubbles。于是「发了文件但一个字没说」的轮次
           * 会 push 一个 `bubbles: []` 的 assistant 项：屏幕上一个只有署名+时间的空壳。
           * （文件卡由下面的循环单独画，不靠这个壳落脚 —— 那本来就是这个分支的本意。）
           * 现在入口就要求真有正文；纯文件轮只画文件卡，绝不留空壳。 */
          bubbles: [text],
          reasoning: _attachReasoning,
          /* 有正文时挂在这里；没正文时思考走独立 think 条 */
          rewindId: numOrNull(turn.rewindId),
          ts: numOrNull(turn.ts),
          edited: Boolean(turn.edited),
          cont: false,
          /* 这一轮的用量（token / 花费）。渲染时挂在她说的话下面，悬停才显示。 */
          usage: turn.usage || null,
          model: String(turn.usage && turn.usage.model || ""),
          replyChars: String(text || "").length,
          userChars: Number(userChars) || 0
        });
      }
    }
    for (let i = 0; i < outs.length; i++) {
      const f = outs[i];
      out.push({
        kind: "file",
        key: key + "-f" + i,
        name: String(f.name || "\u6587\u4EF6"),
        size: Number(f.size) || 0,
        fkind: String(f.kind || "file"),
        path: String(f.path || ""),
        fkey: String(f.key || ""),
        fsig: String(f.sig || ""),
        dir: "out",
        isLive: false
      });
    }
    for (let i = 0; i < tools.length; i++) {
      const t = tools[i] || {};
      if (String(t.name || "") === "compress") continue;
      out.push({
        kind: "tool",
        key: key + "-tl" + i,
        id: String(t.id || ""),
        name: String(t.name || ""),
        args: t.args,
        /* 【2026-11-14 主人报「界面显示跑回归运行中」】历史里 ok=null 意思是「这条命令
         * 当时没跑完就被掐了」（重启/中断）。原来直接标成 'run' → 卡片永远显示「运行中…」，
         * 可那一轮早结束了。现在标 'stopped'（中断），由 ToolCard 显示成「中断」。 */
        status: t.ok === null || t.ok === void 0 ? "stopped" : t.ok ? "ok" : "err",
        output: String(t.output || ""),
        /* 【2026-11-26】工具耗时：agent 收工时算出的 _durMs 落盘成 t.ms，这儿必须透传，
         * 不然 ToolCard 的「完成 · x分x秒」拼不出来（历史路一直丢这个字段）。 */
        ms: Number(t.ms) || 0
      });
    }
    const workers = Array.isArray(turn.workers) ? turn.workers : [];
    for (let i = 0; i < workers.length; i++) {
      const w = workers[i] || {};
      out.push({
        kind: "worker",
        key: key + "-w" + i,
        id: String(w.id == null ? i : w.id),
        name: String(w.name || ""),
        status: String(w.status || "run"),
        steps: Array.isArray(w.steps) ? w.steps : [],
        note: String(w.note || ""),
        /* 【2026-11-11 团队模式】卡上要显示「跑了多久」「几轮几次工具」 */
        startedAt: Number(w.startedAt) || 0,
        endedAt: Number(w.endedAt) || 0,
        rounds: Number(w.rounds) || 0,
        tools: Number(w.tools) || 0
      });
    }
    if (workers.length > 1) {
      const _run = workers.filter((w) => String(w.status || "run") === "run").length;
      const _ok = workers.filter((w) => String(w.status) === "ok").length;
      out.push({ kind: "note", key: key + "-wsum", text: _run + " \u4E2A\u5728\u8DD1 \xB7 " + _ok + " \u4E2A\u56DE\u6765\u4E86", isLive: false });
    }
    return out;
  }
  function liveToItems(items, running, startedAt) {
    const T = Number(startedAt) > 0 ? Number(startedAt) : null;
    const out = [];
    const speaker = turnSpeaker();
    let _pendingThink = "";
    const _flushThink = () => {
      const t = _pendingThink;
      _pendingThink = "";
      if (t.trim()) out.push({ kind: "think", key: "lth-" + out.length, text: t, running: false, isLive: true });
    };
    const _takeThink = (base) => {
      const extra = _pendingThink;
      _pendingThink = "";
      const b = String(base || "");
      if (!b) return extra;
      return extra ? b + "\n\n" + extra : b;
    };
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.k) continue;
      if (it.k !== "think" && it.k !== "text") _flushThink();
      const key = "l-" + i;
      if (it.k === "text") {
        if (!visibleText(it.t)) continue;
        if (!visibleText(it.t)) continue;
        if (/^\s*【压缩记忆[·・]/.test(String(it.t || ""))) continue;
        if ((it.process === true || it._process === true) && isQuietProcessEnabled()) {
          continue;
        }
        out.push({
          kind: "assistant",
          key,
          who: speaker,
          bubbles: [String(it.t || "")],
          reasoning: _takeThink(it.reasoning),
          rewindId: null,
          ts: T,
          edited: false,
          cont: false,
          isLive: true
        });
      } else if (it.k === "think") {
        const thinkText = String(it.t || "");
        if (!visibleText(thinkText)) continue;
        _pendingThink += thinkText;
      } else if (it.k === "tool") {
        if (String(it.name || "") === "compress") continue;
        if (typeof window !== "undefined" && typeof window.__xyToolVisible === "function" && !window.__xyToolVisible(key)) continue;
        out.push({
          kind: "tool",
          key,
          id: String(it.id || ""),
          name: String(it.name || ""),
          args: it.args,
          status: String(it.status || "run"),
          output: String(it.output || ""),
          /* 【2026-11-26】同历史路：tool_end 带的 ms 要透传到卡片，不然跑完不显示耗时。 */
          ms: Number(it.ms) || 0,
          startedAt: Number(it.startedAt) || 0,
          isLive: true
        });
      } else if (it.k === "worker") {
        out.push({
          kind: "worker",
          key,
          id: String(it.id == null ? "" : it.id),
          name: String(it.name || ""),
          status: String(it.status || "run"),
          steps: Array.isArray(it.steps) ? it.steps : [],
          note: String(it.note || ""),
          /* 【2026-11-11 团队模式】耗时用：startedAt 来自 start 事件，
           * endedAt 由服务端在 end 事件那刻补（appendLiveItem）。 */
          startedAt: Number(it.startedAt) || 0,
          endedAt: Number(it.endedAt) || 0,
          rounds: Number(it.rounds) || 0,
          tools: Number(it.tools) || 0,
          isLive: true
        });
      } else if (it.k === "say") {
        if (!visibleText(it.t)) continue;
        out.push({
          kind: "say",
          key,
          who: String(it.who || ""),
          spectator: Boolean(it.spectator),
          bubbles: [String(it.t || "")],
          rewindId: null,
          ts: T,
          edited: false,
          cont: false,
          isLive: true
        });
      } else if (it.k === "file") {
        if (!String(it.path || "") && !String(it.fkey || "")) continue;
        out.push({
          kind: "file",
          key,
          name: String(it.name || "\u6587\u4EF6"),
          size: Number(it.size) || 0,
          fkind: String(it.kind || "file"),
          path: String(it.path || ""),
          fkey: String(it.fkey || ""),
          fsig: String(it.fsig || ""),
          dir: String(it.dir || "out"),
          isLive: true
        });
      } else if (it.k === "user") {
        const text = String(it.t || "");
        const atts = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
        const who = String(it.who || "\u4E3B\u4EBA");
        if (!hasText(text) && !atts.length) continue;
        out.push({
          kind: who === "\u4E3B\u4EBA" ? "user" : "mate",
          key,
          text,
          bubbles: hasText(text) ? [text] : [],
          atts,
          who,
          tag: "\u63D2\u8BDD",
          steer: true,
          ts: Number(it.ts) || null,
          rewindId: it.rewindId != null ? it.rewindId : null,
          edited: false,
          isLive: true
        });
      } else if (it.k === "note") {
        out.push({ kind: "note", key, text: String(it.t || ""), isLive: true });
      }
    }
    _flushThink();
    return out;
  }
  function applySteerSplits(items) {
    const arr = Array.isArray(items) ? items : [];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      const nx = arr[i + 1];
      if (it && it.kind === "assistant" && !it.isLive && nx && (nx.kind === "user" || nx.kind === "mate") && nx.steer && typeof nx.steerAt === "number" && Number.isFinite(nx.steerAt)) {
        const cut = splitSteerAt(it, nx, nx.steerAt);
        if (cut) {
          for (const x of cut) out.push(x);
          i += 1;
          continue;
        }
      }
      out.push(it);
    }
    return out;
  }
  function splitSteerAt(prev, steerItem, at) {
    const bs = Array.isArray(prev.bubbles) ? prev.bubbles.map((b) => String(b == null ? "" : b)) : [];
    const lastIdx = bs.length - 1;
    if (lastIdx < 0) return null;
    const last = bs[lastIdx];
    if (!last) return null;
    const cut = Math.max(0, Math.min(last.length, Math.floor(Number(at) || 0)));
    if (cut >= last.length) return null;
    if (cut === 0 && lastIdx === 0) return [steerItem, prev];
    const frontItem = Object.assign({}, prev, {
      /* 前半保住原 key / rewindId / 用量行 —— 「这一轮」的按钮和用量都挂在它上面，
       * 挪到后半就等于把编辑、回退、分支全挂到了一段"残句"上。 */
      bubbles: cut === 0 ? bs.slice(0, lastIdx) : bs.slice(0, lastIdx).concat([last.slice(0, cut)])
    });
    const backItem = {
      kind: "assistant",
      /* key 必须稳定且不撞：前半是 t-<绝对下标>，后半挂 -sb 后缀。
       * 用绝对下标而不是序号，往前补历史/新来内容都不会让它平移。 */
      key: String(prev.key || "") + "-sb",
      who: prev.who,
      bubbles: [last.slice(cut)],
      /* 编辑/回退/分支/删除四颗按钮只给前半（同一个 turn 不许长出两套按钮） */
      rewindId: null,
      /* 【2026-11-18 改】原来这里是 null —— 插话劈出来的后半截不显示时间，
       * 屏幕上就成了「同一条回复，前半有时间、后半没有」。它本来就是同一条，
       * 时间跟着前半走。 */
      ts: prev && prev.ts || null,
      edited: false,
      /* 【2026-11-26 修·后半截也是「续接段」】
       * 原来写死 false。可这个 backItem 是前半截劈出来的**同一条回复的后半**，
       * 编辑/回退/分支那四颗按钮已经挂在 frontItem 上了（rewindId: null 就是这意思）。
       * 不标 cont 的后果：AssistantBubble 里 `if (it.cont) return;` 拦不住它 →
       * 后半截又长出第二套按钮 = 同一条回复两套按钮。
       * 实测证据：`check-steer-position` 场景 D 报 `[false,true,false]`
       * —— 前半 false（对）、插话后那段 true（对）、**插话后那半截 false（错）**。 */
      cont: true,
      roleHidden: true,
      /* 同一条回复，不重复画署名 */
      usage: null,
      model: "",
      replyChars: last.slice(cut).length,
      userChars: 0,
      isLive: false
    };
    return [frontItem, steerItem, backItem];
  }
  function dedupeFileCards(items) {
    const seen = /* @__PURE__ */ new Set();
    const seenSig = /* @__PURE__ */ new Set();
    const _turnTag = (it) => {
      const k = String(it && it.key || "");
      if (/^l-/i.test(k)) return "live";
      const m = /^t-(\d+)(?:-|$)/.exec(k);
      return m ? "t-" + m[1] : "";
    };
    const _sameRound = (a, b) => {
      const ta = _turnTag(a);
      const tb = _turnTag(b);
      if (!ta || !tb) return false;
      if (ta === "live" || tb === "live") return false;
      return ta === tb;
    };
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it || it.kind !== "file") continue;
      const fk = String(it.fkey || it.path || "");
      const fs = String(it.fsig || "");
      let dup = false;
      if (fk) {
        for (let j = i + 1; j < items.length; j++) {
          const o = items[j];
          if (!o || o.kind !== "file") continue;
          if (String(o.fkey || o.path || "") === fk && _sameRound(it, o)) {
            dup = true;
            break;
          }
        }
      }
      if (!dup && fs) {
        for (let j = i + 1; j < items.length; j++) {
          const o = items[j];
          if (!o || o.kind !== "file") continue;
          const os = String(o.fsig || "");
          if (os && os === fs && _sameRound(it, o)) {
            dup = true;
            break;
          }
        }
      }
      if (dup) {
        items.splice(i, 1);
        continue;
      }
      if (fk) seen.add(fk);
      if (fs) seenSig.add(fs);
    }
    return items;
  }
  function buildMerged(snap) {
    const running = isRunning(snap);
    const _hasPending = Array.isArray(snap.pendingUser) && snap.pendingUser.length > 0;
    const _pendingLanded = (() => {
      try {
        const t = Array.isArray(snap.turns) ? snap.turns : [];
        const _pendingNorm = (x) => {
          try {
            return String(x == null ? "" : x).replace(/\s+/g, "");
          } catch (e) {
            return "";
          }
        };
        let lastU = -1;
        let lastA = -1;
        for (let i = t.length - 1; i >= 0; i--) {
          const r = t[i] && t[i].role;
          if (lastU < 0 && r === "user") lastU = i;
          if (lastA < 0 && r === "assistant") lastA = i;
          if (lastU >= 0 && lastA >= 0) break;
        }
        if (lastU < 0 || lastA <= lastU) return false;
        const _liveStartedAt = Number(snap.live && snap.live.startedAt) || 0;
        const _lastATs = Number(t[lastA] && t[lastA].ts) || 0;
        if (_liveStartedAt > 0 && _lastATs > 0 && _lastATs < _liveStartedAt - 1500) return false;
        const _uTxt = _pendingNorm(t[lastU] && t[lastU].text);
        if (!_uTxt) return false;
        const _pendList = Array.isArray(snap.pendingUser) ? snap.pendingUser : [];
        return _pendList.some((p) => {
          const _pn = _pendingNorm(p && p.text);
          if (!Boolean(_pn)) return false;
          if (!(_pn === _uTxt || _uTxt.endsWith(_pn) || _pn.endsWith(_uTxt))) return false;
          const _pl = Number(p && p.pushLen);
          if (Number.isFinite(_pl) && lastU < _pl) return false;
          return true;
        });
      } catch {
        return false;
      }
    })();
    const _liveTurnId = snap.live && typeof snap.live.turnId === "string" ? snap.live.turnId : "";
    const _liveTurnIndex = (() => {
      if (!_liveTurnId) return -1;
      const t = Array.isArray(snap.turns) ? snap.turns : [];
      for (let i = 0; i < t.length; i++) {
        if (t[i] && t[i].turn === _liveTurnId) return i;
      }
      return -1;
    })();
    const liveItems = Array.isArray(snap.live?.items) ? snap.live.items : [];
    const awaitingHistory = snap.live?.running === false && snap.live.awaitingHistory === true;
    const showLive = running || awaitingHistory;
    const all = showLive && liveItems.length ? trimTurnsForLive(snap.turns, { hasPending: _hasPending, pendingLanded: _pendingLanded, startedAt: Number(snap.live?.startedAt) || 0, liveTurnIndex: _liveTurnIndex }) : snap.turns;
    const sid = snap.sid;
    const _archTurns = Array.isArray(snap.archTurns) ? snap.archTurns : [];
    let start = Number(getWindowStart(sid)) || 0;
    if (!isWindowTouched(sid)) start = Math.max(0, all.length - WINDOW);
    start = Math.max(0, Math.min(start, all.length));
    if (!isWindowTouched(sid)) {
      let _hubs = 0;
      let _i = all.length - 1;
      for (; _i >= 0; _i--) {
        const _cur = all[_i];
        const _next = all[_i + 1];
        if (_cur && _cur.role === "assistant" && (!_next || _next.role !== "assistant")) _hubs += 1;
        if (_hubs > FIRST_HUBS) {
          _i += 1;
          break;
        }
        if (all.length - _i >= FIRST_SOFT_CAP) break;
      }
      const _hubStart = _i < 0 ? 0 : _i;
      let _uSeen = 0;
      let _uStart = all.length;
      for (let _j = all.length - 1; _j >= 0; _j--) {
        const _t = all[_j];
        if (_t && _t.role === "user") {
          _uSeen += 1;
          if (_uSeen >= FIRST_USERS) {
            _uStart = _j;
            break;
          }
        }
      }
      start = Math.max(0, Math.min(_hubStart, _uStart));
      if (all.length - start > FIRST_HARD_CAP) start = all.length - FIRST_HARD_CAP;
      let _csumIdx = -1;
      for (let _j = 0; _j < all.length; _j++) {
        if (all[_j] && all[_j].csum) {
          _csumIdx = _j;
          break;
        }
      }
      if (_csumIdx >= 0 && _csumIdx < start) {
        start = Math.max(_csumIdx, all.length - FIRST_HARD_CAP, 0);
      }
    }
    const items = [];
    let lastUserChars = 0;
    let wantUsageRow = false;
    let lastAsst = null;
    let lastAsstTurn = "";
    for (let i = start; i < all.length; i++) {
      const turn = all[i];
      const part = turnToItems(turn, i, lastUserChars);
      if (turn && turn.role === "user") {
        lastUserChars = String(turn.text || "").length;
        wantUsageRow = true;
        if (!turn.steer && !Number.isFinite(turn.steerAt)) {
          lastAsst = null;
          lastAsstTurn = "";
        }
      }
      const turnId = turn && typeof turn.turn === "string" && turn.turn || "";
      for (const it of part) {
        const prev = items.length ? items[items.length - 1] : null;
        let target = null;
        if (it.kind === "assistant" && !it.isLive) {
          if (turnId && lastAsstTurn === turnId && lastAsst && lastAsst.who === it.who) {
            target = lastAsst;
          } else if ((!turnId || !lastAsstTurn) && prev && prev.kind === "assistant" && prev.who === it.who && !prev.isLive) {
            target = prev;
          }
        }
        if (target) {
          if (Array.isArray(it.bubbles) && it.bubbles.length) {
            it.cont = true;
            it.roleHidden = true;
          }
          if (it.reasoning) target.reasoning = String(it.reasoning);
          if (it.rewindId != null) target.rewindId = target.rewindId == null ? it.rewindId : target.rewindId;
          if (it.usageRow) target.usageRow = true;
          if (it.usage && !target.usage) target.usage = it.usage;
        }
        if (it.kind === "assistant" && wantUsageRow) {
          const _hasTalk = Array.isArray(it.bubbles) && it.bubbles.some((b) => visibleText(b) !== "");
          if (_hasTalk) {
            it.usageRow = true;
            wantUsageRow = false;
          }
        }
        if (it.cont && items.length) {
          const _pv = items[items.length - 1];
          if (_pv && _pv.kind === "assistant") _pv.contNext = true;
        }
        items.push(it);
        if (it.kind === "assistant" && !it.isLive) {
          lastAsst = it;
          lastAsstTurn = turnId;
        }
      }
    }
    for (let _i = 0; _i < items.length; _i++) {
      const _head = items[_i];
      if (!_head || _head.kind !== "assistant" || _head.cont || _head.isLive) continue;
      let _lastAsstIdx = -1;
      for (let _j = _i + 1; _j < items.length; _j++) {
        const _x = items[_j];
        if (!_x) break;
        if (_x.kind === "user" && !(_x.steer || Number.isFinite(_x.steerAt))) break;
        if (_x.kind === "assistant") {
          if (_x.isLive) break;
          if (!_x.cont) break;
          _lastAsstIdx = _j;
        }
      }
      if (_lastAsstIdx < 0) continue;
      const _tail = items[_lastAsstIdx];
      if (!_tail || _tail === _head) continue;
      _tail.actionOwner = true;
      _tail.rewindId = _head.rewindId;
      if (_head.usageRow) {
        _tail.usageRow = true;
        _head.usageRow = false;
      }
      if (_head.usage) _tail.usage = _tail.usage || _head.usage;
      if (!_tail.model) _tail.model = _head.model || "";
      if (!_tail.replyChars) _tail.replyChars = _head.replyChars;
      if (!_tail.userChars) _tail.userChars = _head.userChars;
      {
        const _all = [];
        for (let _k = _i; _k <= _lastAsstIdx; _k++) {
          const _y = items[_k];
          if (_y && _y.kind === "assistant" && Array.isArray(_y.bubbles)) {
            for (const _b of _y.bubbles) {
              const _s = String(_b == null ? "" : _b);
              if (_s) _all.push(_s);
            }
          }
        }
        if (_all.length) _tail.copyBubbles = _all;
      }
      _head.actionMoved = true;
    }
    const _liveEnded = snap.live?.running === false && !awaitingHistory;
    const _pendLandedHist = (() => {
      try {
        const _t = Array.isArray(snap.turns) ? snap.turns : [];
        const _pl = (snap.pendingUser || [])[0] ? Number((snap.pendingUser || [])[0].pushLen) : NaN;
        const _from = Number.isFinite(_pl) && _pl >= 0 ? _pl : 0;
        const _norm2 = (x) => String(x == null ? "" : x).replace(/\s+/g, "");
        const _mine = (snap.pendingUser || []).map((p) => _norm2(p && p.text)).filter(Boolean);
        if (!_mine.length) return false;
        for (let _i = _from; _i < _t.length; _i++) {
          const _tm = _t[_i];
          if (!_tm || _tm.role !== "user") continue;
          const _tt = _norm2(_tm.text);
          if (!_tt) continue;
          if (_mine.some((n) => _tt === n || _tt.endsWith(n) || n.endsWith(_tt))) return true;
        }
        return false;
      } catch {
        return false;
      }
    })();
    const pend = _liveEnded || _pendingLanded || _pendLandedHist ? [] : (snap.pendingUser || []).map((p) => ({
      kind: p.who && p.who !== "\u4E3B\u4EBA" ? "mate" : "user",
      key: p.id.indexOf("p") === 0 ? "p-" + p.id.slice(1) : "p-" + p.id,
      text: p.text,
      /* 【2026-11-13 同修】乐观气泡那条 mate 也缺 bubbles——切身份当场发的那句
       * 同样只剩名字没正文。 */
      bubbles: hasText(p.text) ? [String(p.text || "")] : [],
      atts: p.atts,
      who: p.who,
      tag: p.tag,
      rewindId: p.rewindId,
      ts: Date.now(),
      edited: false,
      isLive: true
    }));
    const live = showLive ? liveToItems(liveItems, running, Number(snap.live?.startedAt) || 0) : [];
    if (awaitingHistory) {
      for (const item of live) {
        if (item.kind === "assistant") item.isLive = false;
      }
    }
    const noteItems = (snap.notes || []).map((n) => ({ kind: "note", key: n.id, text: n.text, actions: n.actions || null }));
    const _archItems = [];
    for (let _ai = 0; _ai < _archTurns.length; _ai++) {
      const _at = _archTurns[_ai];
      const _part = turnToItems(_at, -1 - _ai, 0);
      for (const _it of _part) _archItems.push(_it);
    }
    if (snap.compressing) {
      noteItems.unshift({ kind: "note", key: "compressing-hint", text: "\u6B63\u5728\u538B\u7F29\u4E0A\u4E0B\u6587\u2026\uFF08\u628A\u66F4\u65E9\u7684\u6765\u56DE\u6298\u6210\u6458\u8981\uFF0C\u539F\u6587\u5B58\u6863\u53EF\u89E6\u9876\u89E3\u9501\uFF09" });
    }
    const _archSegsDone = /* @__PURE__ */ new Set();
    for (const _at of _archTurns) if (_at && _at.segId) _archSegsDone.add(String(_at.segId));
    let _topArchSeg = "";
    for (const _it of items) {
      if (_it && _it.kind === "csum" && _it.hasArchive && !_archSegsDone.has(String(_it.hasArchive))) {
        _topArchSeg = String(_it.hasArchive);
        break;
      }
    }
    const _hiddenTurns = Math.max(0, start);
    const _earlyHint = _hiddenTurns > 0 && !_archItems.length ? { kind: "note", key: "early-hint", earlyHint: true, text: "\u66F4\u65E9\u8FD8\u6709 " + _hiddenTurns + " \u6761\u5386\u53F2\u6CA1\u753B\u5B8C\uFF08\u5171 " + all.length + " \u6761\uFF09\uFF0C\u5F80\u4E0A\u6EDA\u52A0\u8F7D" } : null;
    const _mergedItems = dedupeFileCards(_archItems.concat(_earlyHint ? [_earlyHint] : [], applySteerSplits(items), pend, live, noteItems));
    return {
      running,
      start,
      totalTurns: all.length,
      hiddenTurns: _hiddenTurns,
      archSeg: _topArchSeg,
      archCount: _archItems.length,
      /* 【2026-11-11】历史这一份先过一道「插话劈段」：带 steerAt 的插话要把她那段话
       * 劈成两半、自己嵌在中间（见 applySteerSplits）。只对历史做 —— pend 是新发的
       * 那句（没有 steerAt），live 那边服务端已经按事件顺序排好了。
       * 【#814】_mergedItems 已在上方拼好（含 early-hint 行），这里直接用它。 */
      items: _mergedItems
    };
  }

  // src-ui/UserBubble.jsx
  var import_react2 = __toESM(require_react());

  // src-ui/bridge.js
  function mdInto(el, text) {
    if (!el) return;
    const raw = String(text == null ? "" : text);
    try {
      if (typeof window.mdInto === "function") {
        window.mdInto(el, raw);
        return;
      }
    } catch (e) {
      try {
        console.warn("[log-view] mdInto \u5931\u8D25\uFF0C\u9000\u6210\u7EAF\u6587\u672C:", e && e.message ? e.message : e);
      } catch (e2) {
      }
    }
    el.textContent = raw;
  }
  function niceTool(name, args) {
    try {
      if (typeof window.niceTool === "function") return String(window.niceTool(name, args) || "");
    } catch (e) {
    }
    return String(name || "\u5DE5\u5177");
  }
  function tidyToolText(v) {
    try {
      if (typeof window.tidyToolText === "function") return String(window.tidyToolText(v) || "");
    } catch (e) {
    }
    return String(v == null ? "" : v);
  }
  function thinkPeek(text) {
    try {
      if (typeof window.thinkPeekTail === "function") return String(window.thinkPeekTail(text) || "");
    } catch (e) {
    }
    return "";
  }
  var MATE_DEFAULT_COLOR = "#e6e6e6";
  var BUILTIN_MATE_COLORS = {
    "\u5C0F\u9C7C": "#f0a6a0",
    "\u5C0F\u9CB8": "#5b9bd5"
  };
  var CACHE_KEY = "xy_mateColors.v1";
  function readColorCache() {
    try {
      const raw = window.localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const j = JSON.parse(raw);
      if (!j || typeof j !== "object" || Array.isArray(j)) return null;
      return j;
    } catch (e) {
      return null;
    }
  }
  function writeColorCache() {
    try {
      const o = {};
      for (const [k, v] of mateColors) o[k] = v;
      window.localStorage.setItem(CACHE_KEY, JSON.stringify(o));
    } catch (e) {
    }
  }
  var mateColors = new Map(Object.entries(BUILTIN_MATE_COLORS));
  try {
    const cached = readColorCache();
    if (cached) {
      for (const k of Object.keys(cached)) {
        const c = String(cached[k] || "").trim();
        if (c) mateColors.set(String(k), c);
      }
    }
  } catch (e) {
  }
  var mateColorsAsked = false;
  function bumpLogView() {
    try {
      if (typeof window !== "undefined" && window.__logStore && typeof window.__logStore.bump === "function") {
        window.__logStore.bump();
      }
    } catch (e) {
    }
  }
  function primeMateColors() {
    if (mateColorsAsked) return;
    mateColorsAsked = true;
    try {
      fetch("/api/agents").then((r) => r.json()).then((r) => {
        const list = r && Array.isArray(r.agents) ? r.agents : [];
        let changed = false;
        for (const a of list) {
          if (!a || !a.name || !a.color) continue;
          const nm = String(a.name);
          const c = String(a.color).trim().toLowerCase();
          if (!c || mateColors.get(nm) === c) continue;
          mateColors.set(nm, c);
          changed = true;
        }
        writeColorCache();
        if (changed) bumpLogView();
      }).catch(() => {
      });
    } catch (e) {
    }
  }
  function applyMateColor(name, color) {
    const nm = String(name == null ? "" : name).trim();
    const c = String(color == null ? "" : color).trim().toLowerCase();
    if (!nm || !c) return false;
    mateColors.set(nm, c);
    writeColorCache();
    bumpLogView();
    return true;
  }
  function mateColorOf(name) {
    const nm = String(name == null ? "" : name).trim();
    if (!nm) return "";
    primeMateColors();
    const own = mateColors.get(nm);
    if (own) return own;
    try {
      if (typeof window.mateColorOf === "function") {
        const c = String(window.mateColorOf(nm) || "").trim();
        if (c && c.toLowerCase() !== MATE_DEFAULT_COLOR) return c;
      }
    } catch (e) {
    }
    return MATE_DEFAULT_COLOR;
  }
  function fmtSize(n) {
    try {
      if (typeof window.fmtSize === "function") return String(window.fmtSize(n) || "");
    } catch (e) {
    }
    return n ? String(n) : "";
  }
  function fmtDur(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const s = Math.floor(ms / 1e3);
    if (s < 1) return "";
    if (s < 60) return s + "\u79D2";
    const m = Math.floor(s / 60);
    if (m < 60) return m + "\u5206" + s % 60 + "\u79D2";
    return Math.floor(m / 60) + "\u65F6" + m % 60 + "\u5206";
  }
  function formatArgs(args) {
    if (args == null || args === "") return "";
    if (typeof args === "object") {
      try {
        return Object.keys(args).map((k) => {
          const v = args[k];
          let s = v && typeof v === "object" ? JSON.stringify(v) : String(v);
          if (s.length > 300) s = s.slice(0, 300) + "\u2026";
          return k + ": " + s;
        }).join("\n");
      } catch (e) {
        return String(args);
      }
    }
    return String(args);
  }
  function toolTarget(name, args) {
    try {
      let a = args;
      if (typeof a === "string") {
        const s = a.trim();
        if (s.startsWith("{") || s.startsWith("[")) {
          try {
            const o = JSON.parse(s);
            if (o && typeof o === "object") a = o;
          } catch (e) {
          }
        }
      }
      let raw = "";
      if (typeof a === "string") raw = a;
      else if (a && typeof a === "object") {
        const keys = [
          "path",
          "file",
          "filePath",
          "filepath",
          "dir",
          "folder",
          "pattern",
          "query",
          "url",
          "command",
          "cmd",
          "text",
          "name",
          "id",
          "title"
        ];
        for (const k of keys) {
          const v = a[k];
          if (typeof v === "string" && v.trim()) {
            raw = v.trim();
            break;
          }
        }
      }
      raw = String(raw || "").replace(/\s+/g, " ").trim();
      if (!raw) return "";
      if (/^[[{]/.test(raw)) return "";
      if (/^[A-Za-z]:[\\/]|^\\\\/.test(raw) && !/\s/.test(raw)) {
        const parts = raw.split(/[\\/]/).filter(Boolean);
        if (parts.length > 3) raw = "\u2026\\" + parts.slice(-2).join("\\");
      }
      if (raw.length > 56) raw = raw.slice(0, 56) + "\u2026";
      return raw;
    } catch (e) {
      return "";
    }
  }

  // src-ui/EditArea.jsx
  var import_react = __toESM(require_react());
  var import_jsx_runtime = __toESM(require_jsx_runtime());
  function EditArea({ text, at, msgAt }) {
    const [draft, setDraft] = (0, import_react.useState)(String(text == null ? "" : text));
    const [busy, setBusy] = (0, import_react.useState)(false);
    const ta = (0, import_react.useRef)(null);
    (0, import_react.useEffect)(() => {
      const el = ta.current;
      if (!el) return;
      try {
        el.focus({ preventScroll: true });
      } catch (e) {
        try {
          el.focus();
        } catch (e2) {
        }
      }
      try {
        el.selectionStart = el.selectionEnd = el.value.length;
      } catch (e3) {
      }
    }, []);
    const note = (t) => {
      try {
        window.addSysNote && window.addSysNote(t);
      } catch (e) {
      }
    };
    const refreshHistory = async () => {
      try {
        const r = await fetch("/api/sessions/select", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: window.sessionId })
        }).then((x) => x.json()).catch(() => null);
        if (r && r.session && Array.isArray(r.session.turns) && typeof window.renderTurns === "function") {
          window.renderTurns(r.session.turns, { force: true });
        }
      } catch (e) {
      }
    };
    const save = async () => {
      const next = draft;
      if (!next.trim()) {
        note("\u4E0D\u80FD\u6539\u6210\u7A7A\u7684\u3002");
        return;
      }
      if (next === String(text == null ? "" : text)) {
        endEdit();
        return;
      }
      let _arch = null;
      try {
        const e = getEdit();
        if (e && e.arch) _arch = e.arch;
      } catch (e) {
      }
      if (_arch) {
        setBusy(true);
        const ra = await fetch("/api/sessions/edit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: window.sessionId, segId: _arch.segId, segLocal: _arch.segLocal, text: next })
        }).then((x) => x.json()).catch(() => null);
        setBusy(false);
        if (!ra || ra.error) {
          note("\u6539\u4E0D\u4E86\uFF1A" + (ra && ra.error || "\u7F51\u7EDC\u9519\u8BEF"));
          return;
        }
        endEdit();
        note("\u6539\u597D\u4E86\uFF08\u6539\u7684\u662F\u538B\u7F29\u5B58\u6863\u91CC\u7684\u539F\u6587\uFF0C\u4E0D\u8FDB\u5F53\u524D\u4E0A\u4E0B\u6587\uFF09\u3002");
        try {
          window.__logStore && window.__logStore.refreshAfterArchiveOp && await window.__logStore.refreshAfterArchiveOp();
        } catch (e) {
        }
        return;
      }
      setBusy(true);
      const r = await fetch("/api/sessions/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        /* 【2026-11-10 修·编辑保存必失败（真 bug，主人报「编辑有没有问题」查出来的）】
         *
         * 这里原来只传 { id, text } —— **漏了 at**。
         * 后端 editMessage(session, at, text) 要靠 at 定位改哪一句：
         *   const n = Number(idx);  // idx = undefined → NaN
         *   if (!Number.isInteger(n) || ...) return null;  → 「这句不能改（系统消息、或者已经不存在了）」
         * 于是主人点「存上」必然失败，还以为是这句话本身不能改。
         * 实测对比：不传 at → error；传正确的 at → ok:true, unchanged:false。
         *
         * 注意 at 可能为 0（下标 0 是合法的），所以用 Number.isFinite 判而不是真值判。
         */
        body: JSON.stringify({
          id: window.sessionId,
          ...Number.isFinite(Number(at)) ? { at: Number(at) } : {},
          /* 【2026-11-12 加·msgAt】上下文整理会把历史折短，老下标会漂移；
           * 时间戳不会 —— 服务端优先按它定位，at 只当提示用。 */
          ...Number.isFinite(Number(msgAt)) && Number(msgAt) > 0 ? { msgAt: Number(msgAt) } : {},
          text: next
        })
      }).then((x) => x.json()).catch(() => null);
      setBusy(false);
      if (!r || r.error) {
        note("\u6539\u4E0D\u4E86\uFF1A" + (r && r.error || "\u7F51\u7EDC\u9519\u8BEF"));
        return;
      }
      endEdit();
      const md = r.memory;
      note(md && md.changed ? `\u6539\u597D\u4E86\uFF0C\u4E0B\u4E00\u53E5\u5C31\u6309\u65B0\u7684\u6765\u3002\u8BB0\u5FC6\u672C\u5B50\u4E5F\u8DDF\u7740\u6539\u4E86 ${md.lines || 1} \u5904\u3002` : "\u6539\u597D\u4E86\uFF0C\u4E0B\u4E00\u53E5\u5C31\u6309\u65B0\u7684\u6765\u3002\u8BB0\u5FC6\u672C\u5B50\u91CC\u6CA1\u627E\u5230\u63D0\u5230\u8FD9\u53E5\u7684\u5730\u65B9\uFF0C\u672C\u5B50\u6CA1\u52A8\u3002");
      await refreshHistory();
    };
    const undo = async () => {
      try {
        const e = getEdit();
        if (e && e.arch) {
          note("\u538B\u7F29\u5B58\u6863\u91CC\u7684\u8FD9\u53E5\u6CA1\u6709\u300C\u64A4\u9500\u4E0A\u6B21\u4FEE\u6539\u300D\u2014\u2014\u8981\u6539\u56DE\u76F4\u63A5\u518D\u7F16\u8F91\u4E00\u6B21\u5373\u53EF\u3002");
          return;
        }
      } catch (e) {
      }
      setBusy(true);
      const r = await fetch("/api/sessions/edit-undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: window.sessionId, at })
      }).then((x) => x.json()).catch(() => null);
      setBusy(false);
      if (!r || r.error) {
        note("\u64A4\u9500\u4E0D\u4E86\uFF1A" + (r && r.error || "\u7F51\u7EDC\u9519\u8BEF"));
        return;
      }
      if (r.unchanged) {
        note("\u8FD9\u53E5\u6CA1\u6539\u8FC7\uFF0C\u6CA1\u5F97\u64A4\u9500\u3002");
        return;
      }
      endEdit();
      note(r.memory && r.memory.changed ? "\u64A4\u9500\u4E86\uFF0C\u8BB0\u5FC6\u672C\u5B50\u4E5F\u4E00\u8D77\u9000\u56DE\u53BB\u4E86\u3002" : "\u64A4\u9500\u4E86\u3002");
      await refreshHistory();
    };
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "bubble editing", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "textarea",
        {
          ref: ta,
          className: "editArea",
          value: draft,
          spellCheck: false,
          disabled: busy,
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              endEdit();
            }
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              save();
            }
          }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "editActions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "primary", disabled: busy, onClick: save, children: "\u5B58\u4E0A" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", disabled: busy, onClick: undo, children: "\u64A4\u9500\u4E0A\u6B21\u4FEE\u6539" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", disabled: busy, onClick: endEdit, children: "\u4E0D\u6539\u4E86" })
      ] })
    ] });
  }

  // src-ui/UserBubble.jsx
  var import_jsx_runtime2 = (
    /* data-xy-path：拖选 Ctrl+C 时 index.html 靠它认出「选区里带附件」并把真文件写进剪贴板
     * （2026-12-28 修：以前节点上没有任何路径标记，选区复制永远只带走文字）。 */
    __toESM(require_jsx_runtime())
  );
  function mediaKindOf(a) {
    const ext = String(a && a.path || "").split(".").pop().toLowerCase();
    if (a && a.kind === "video") return "video";
    if (a && a.kind === "audio") return "audio";
    if (["mp4", "webm", "mkv", "mov", "m4v", "flv"].includes(ext)) return "video";
    if (["mp3", "wav", "m4a", "flac", "ogg", "aac"].includes(ext)) return "audio";
    return "";
  }
  function rawUrl(path, download) {
    return "/api/attach/raw?path=" + encodeURIComponent(String(path || "")) + (download ? "&download=1" : "");
  }
  function AttachChip({ a }) {
    const src = a.dataUrl || rawUrl(a.path, false);
    const [failedSrc, setFailedSrc] = (0, import_react2.useState)(null);
    const isImage = a.kind === "image";
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "attachChip", title: a.path || "", "data-xy-path": a.path || "", "data-xy-name": a.name || "", "data-xy-kind": a.kind || "", children: [
      isImage && failedSrc !== src ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "img",
        {
          className: "thumb",
          alt: a.name || "",
          title: a.name || a.path || "",
          src,
          onClick: () => {
            try {
              window.openImgView && window.openImgView(src);
            } catch (e) {
            }
          },
          onError: () => setFailedSrc(src)
        }
      ) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "ficon", children: isImage ? "\u{1F5BC}" : "\u{1F4C4}" }),
      !isImage || failedSrc === src ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "aname", children: a.name || "" }) : null
    ] });
  }
  function MediaRow({ a }) {
    const kind = mediaKindOf(a);
    const src = rawUrl(a.path, false);
    return (
      /* data-xy-*：同 AttachChip——拖选复制要认出选区里带附件（2026-12-28）。 */
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "fileRow", "data-xy-path": a.path || "", "data-xy-name": a.name || "", "data-xy-kind": a.kind || "", children: [
        kind === "video" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("video", { controls: true, preload: "metadata", src }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("audio", { controls: true, preload: "metadata", src }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "finfo", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "fname", children: (kind === "video" ? "\u{1F3AC} " : "\u{1F3B5} ") + String(a.name || "") }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "fsize", children: a.size ? fmtSize(a.size) : "" }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("a", { className: "fdl", href: rawUrl(a.path, true), download: a.name || "", children: "\u4E0B\u8F7D" })
        ] })
      ] })
    );
  }
  function MessageAttachments({ attachments }) {
    const list = Array.isArray(attachments) ? attachments.filter((a) => a && a.path) : [];
    if (!list.length) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "msgAttach", children: list.map((a, i) => mediaKindOf(a) ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(MediaRow, { a }, "m" + i) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(AttachChip, { a }, "c" + i)) });
  }
  function UserBubble({ it }) {
    const wrap = (0, import_react2.useRef)(null);
    (0, import_react2.useEffect)(() => {
      const w = wrap.current;
      if (!w) return;
      try {
        if (!w.querySelector(".msgTime") && window.attachTime) window.attachTime(w, it.ts);
      } catch (e) {
      }
      if (it.archived) {
        const _a = { segId: it.segId, segLocal: it.segLocal, msgAt: it.ts, structured: it.structured };
        try {
          window.attachArchRewind && window.attachArchRewind(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchEdit && window.attachArchEdit(w, _a, () => beginEdit(it.key, null, _a));
        } catch (e) {
        }
        try {
          window.attachArchBranchBtn && window.attachArchBranchBtn(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchDelBtn && window.attachArchDelBtn(w, _a);
        } catch (e) {
        }
        return;
      }
      try {
        window.attachRewind && window.attachRewind(w, it.rewindId);
      } catch (e) {
      }
      try {
        window.attachEdit && window.attachEdit(w, it.rewindId, () => beginEdit(it.key, it.rewindId));
      } catch (e) {
      }
      try {
        window.attachBranchBtn && window.attachBranchBtn(w, it.rewindId);
      } catch (e) {
      }
      try {
        window.attachDelBtn && window.attachDelBtn(w, it.rewindId, it.ts);
      } catch (e) {
      }
      try {
        const _ua = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
        window.attachCopyBtn && window.attachCopyBtn(
          w,
          void 0,
          _ua.length ? () => _ua : void 0
        );
      } catch (e) {
      }
    }, [it.rewindId, it.ts, it.key, it.archived, it.segId, it.segLocal, it.structured]);
    const editing = (() => {
      try {
        const e = getEdit();
        return !!e && e.key === it.key;
      } catch (e) {
        return false;
      }
    })();
    const cls = "msg user" + (editing ? " editing" : "") + (it.edited ? " edited" : "");
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
      "div",
      {
        className: cls,
        ref: wrap,
        "data-rewind-id": it.rewindId == null ? void 0 : String(it.rewindId),
        "data-at": it.rewindId == null ? void 0 : String(it.rewindId),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "role", children: [
            String(it.who || "\u4E3B\u4EBA"),
            it.tag ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "interjectTag", children: it.tag }) : null
          ] }),
          editing ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(MessageAttachments, { attachments: it.atts }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(EditArea, { text: String(it.text || ""), at: it.rewindId, msgAt: it.ts })
          ] }) : String(it.text || "") || Array.isArray(it.atts) && it.atts.length ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "bubble", children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(MessageAttachments, { attachments: it.atts }),
            String(it.text || "")
          ] }) : null
        ]
      }
    );
  }

  // src-ui/AssistantBubble.jsx
  var import_react4 = __toESM(require_react());

  // src-ui/MdDiv.jsx
  var import_react3 = __toESM(require_react());
  var import_jsx_runtime3 = __toESM(require_jsx_runtime());
  function MdDiv({ className, text, style, divRef, attrs }) {
    const inner = (0, import_react3.useRef)(null);
    const setRef = (el) => {
      inner.current = el;
      if (divRef) divRef.current = el;
    };
    (0, import_react3.useLayoutEffect)(() => {
      mdInto(inner.current, text);
    }, [text]);
    return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className, style, ref: setRef, ...attrs || {} });
  }

  // src-ui/AssistantBubble.jsx
  var import_jsx_runtime4 = __toESM(require_jsx_runtime());
  var __seenSegs = /* @__PURE__ */ new Set();
  function TypedText({ text, animate, streaming, segKey, className, attrs }) {
    const full = String(text == null ? "" : text);
    const boot = (() => {
      if (!animate) return full.length;
      if (__seenSegs.has(segKey)) return full.length;
      if (full.length > 900) return full.length;
      return 0;
    })();
    const [shown, setShown] = (0, import_react4.useState)(boot);
    const curRef = (0, import_react4.useRef)(boot);
    const targetRef = (0, import_react4.useRef)(full);
    targetRef.current = full;
    const animateRef = (0, import_react4.useRef)(animate);
    animateRef.current = animate;
    const runningRef = (0, import_react4.useRef)(false);
    (0, import_react4.useEffect)(() => {
      if (!animate && curRef.current >= String(text || "").length) return void 0;
      __seenSegs.add(segKey);
      runningRef.current = true;
      let last = 0;
      let lastPublish = -Infinity;
      let id = 0;
      const step = (ts) => {
        const target = String(targetRef.current || "").length;
        let cur = curRef.current;
        if (cur > target) {
          cur = target;
          curRef.current = cur;
          setShown(cur);
        }
        if (cur < target) {
          const now = typeof ts === "number" ? ts : performance.now();
          const dt = last ? Math.min(0.12, Math.max(0, (now - last) / 1e3)) : 0.016;
          last = now;
          const gap = target - cur;
          if (gap <= 60) {
            cur = target;
          } else {
            const cps = gap > 300 ? 420 : 150;
            cur = Math.min(target, cur + Math.max(1, Math.round(cps * dt)));
          }
          curRef.current = cur;
          if (cur === target || now - lastPublish >= 100) {
            lastPublish = now;
            setShown(cur);
          }
        } else if (!animateRef.current) {
          runningRef.current = false;
          return;
        }
        id = requestAnimationFrame(step);
      };
      id = requestAnimationFrame(step);
      return () => {
        cancelAnimationFrame(id);
        runningRef.current = false;
      };
    }, [segKey]);
    const typing = shown < full.length || animate && streaming;
    return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      MdDiv,
      {
        className: (className || "bubble") + (typing ? " streaming" : ""),
        text: shown < full.length ? full.slice(0, shown) : full,
        attrs
      }
    );
  }
  function AssistantBubble({ it, ask, streaming, modelBadge }) {
    const wrap = (0, import_react4.useRef)(null);
    const bubbles = Array.isArray(it.bubbles) ? it.bubbles : [];
    const who = String(it.who || "\u5C0F\u9C7C");
    const reasoning = String(it.reasoning || "");
    const [showReasoning, setShowReasoning] = (0, import_react4.useState)(false);
    const showReasoningRef = (0, import_react4.useRef)(false);
    (0, import_react4.useEffect)(() => {
      const reset = () => {
        if (showReasoningRef.current) {
          showReasoningRef.current = false;
          setShowReasoning(false);
        }
      };
      window.addEventListener("xiaoyu:user-message", reset);
      return () => window.removeEventListener("xiaoyu:user-message", reset);
    }, []);
    const toggleReasoning = (show) => {
      showReasoningRef.current = show;
      setShowReasoning(show);
    };
    const lastIdx = bubbles.length - 1;
    const liveItem = it.isLive === true;
    (0, import_react4.useEffect)(() => {
      const w = wrap.current;
      if (!w) return;
      try {
        if (!w.querySelector(".msgTime") && window.attachTime) window.attachTime(w, it.ts);
      } catch (e) {
      }
      if (it.actionMoved) return;
      if (it.cont && !it.actionOwner) return;
      if (it.archived) {
        const _a = { segId: it.segId, segLocal: it.segLocal, msgAt: it.ts, structured: it.structured };
        try {
          window.attachArchRewind && window.attachArchRewind(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchEdit && window.attachArchEdit(w, _a, () => beginEdit(it.key, null, _a));
        } catch (e) {
        }
        try {
          window.attachArchBranchBtn && window.attachArchBranchBtn(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchDelBtn && window.attachArchDelBtn(w, _a);
        } catch (e) {
        }
      } else {
        try {
          window.attachEdit && window.attachEdit(w, it.rewindId, () => beginEdit(it.key, it.rewindId));
        } catch (e) {
        }
        try {
          window.attachBranchBtn && window.attachBranchBtn(w, it.rewindId);
        } catch (e) {
        }
        try {
          window.attachRetry && window.attachRetry(w, ask ? [{ at: ask.at, text: ask.text }] : []);
        } catch (e) {
        }
        try {
          window.attachDelBtn && window.attachDelBtn(w, it.rewindId, it.ts);
        } catch (e) {
        }
      }
      try {
        const _cb = it.copyBubbles;
        const _aa = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
        window.attachCopyBtn && window.attachCopyBtn(
          w,
          Array.isArray(_cb) && _cb.length ? () => _cb.join("\n\n") : void 0,
          _aa.length ? () => _aa : void 0
        );
      } catch (e) {
      }
    }, [it.rewindId, it.ts, it.cont, it.actionOwner, it.actionMoved, it.key, ask && ask.at, ask && ask.text, it.archived, it.segId, it.segLocal, it.structured]);
    (0, import_react4.useEffect)(() => {
      const w = wrap.current;
      if (!w) return;
      const els = w.querySelectorAll(".bubble");
      els.forEach((el, i) => {
        try {
          window.maybeFoldBubble && window.maybeFoldBubble(el, bubbles[i]);
        } catch (e) {
        }
      });
    }, [bubbles.join("\0")]);
    const editing = (() => {
      try {
        const e = getEdit();
        return !!e && e.key === it.key;
      } catch (e) {
        return false;
      }
    })();
    const color = who !== "\u5C0F\u9C7C" ? mateColorOf(who) : "";
    const contCls = it.cont ? " cont" : "";
    const hideRole = it.roleHidden === true || it.cont === true && it.roleHidden !== false;
    const contNextCls = it.contNext ? " contNext" : "";
    const ownerCls = it.actionOwner ? " actionOwner" : "";
    const cls = "msg assistant" + contCls + contNextCls + ownerCls + (it.edited ? " edited" : "") + (editing ? " editing" : "") + (it.aside ? " aside" : "");
    return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
      "div",
      {
        className: cls,
        ref: wrap,
        "data-who-name": who !== "\u5C0F\u9C7C" ? who : void 0,
        "data-rewind-id": it.rewindId == null ? void 0 : String(it.rewindId),
        "data-at": it.rewindId == null ? void 0 : String(it.rewindId),
        children: [
          hideRole ? null : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "role", style: color ? { color } : void 0, children: [
            who,
            modelBadge ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "modelTag", title: "\u8FD9\u4E00\u8F6E\u7528\u7684\u6A21\u578B\uFF1A" + modelBadge, children: modelBadge }) : null
          ] }),
          editing ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(EditArea, { text: bubbles.join("\n\n"), at: it.rewindId, msgAt: it.ts }) : bubbles.map((t, i) => {
            const cls2 = "bubble" + (i > 0 ? " cont" : "");
            if (reasoning && i === lastIdx && showReasoning) {
              return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "div",
                {
                  className: cls2 + " reasoningToggle reasoningShown",
                  role: "button",
                  tabIndex: 0,
                  "aria-label": "\u5207\u56DE\u56DE\u590D\u6B63\u6587",
                  title: "\u70B9\u51FB\u5207\u56DE\u56DE\u590D\u6B63\u6587",
                  onClick: () => toggleReasoning(false),
                  onKeyDown: (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleReasoning(false);
                    }
                  },
                  children: reasoning
                },
                "b" + i + ":" + String(it.key || "") + ":reasoning"
              );
            }
            if (i === lastIdx) {
              return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                TypedText,
                {
                  segKey: String(it.key || "") + "#" + i,
                  text: String(t == null ? "" : t),
                  animate: liveItem,
                  streaming: !!streaming && i === lastIdx,
                  className: cls2 + (reasoning && i === lastIdx ? " reasoningToggle" : ""),
                  attrs: reasoning && i === lastIdx ? {
                    onClick: () => toggleReasoning(true),
                    onKeyDown: (e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleReasoning(true);
                      }
                    },
                    role: "button",
                    tabIndex: 0,
                    "aria-label": "\u70B9\u51FB\u67E5\u770B\u601D\u8003\u5185\u5BB9",
                    title: "\u70B9\u51FB\u67E5\u770B\u601D\u8003\u5185\u5BB9"
                  } : void 0
                },
                "b" + i + ":" + String(it.key || "")
              );
            }
            return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(MdDiv, { className: cls2, text: String(t == null ? "" : t) }, "b" + i);
          })
        ]
      }
    );
  }

  // src-ui/MateBubble.jsx
  var import_react5 = __toESM(require_react());
  var import_jsx_runtime5 = __toESM(require_jsx_runtime());
  function MateBubble({ it, ask }) {
    const wrap = (0, import_react5.useRef)(null);
    const who = String(it.who || "\u5C0F\u9CB8");
    const bubbles = Array.isArray(it.bubbles) && it.bubbles.length ? it.bubbles : String(it.text || "").trim() ? [String(it.text || "")] : [];
    (0, import_react5.useEffect)(() => {
      const w = wrap.current;
      if (!w) return;
      try {
        if (!w.querySelector(".msgTime") && window.attachTime) window.attachTime(w, it.ts);
      } catch (e) {
      }
      if (it.archived) {
        const _a = { segId: it.segId, segLocal: it.segLocal, msgAt: it.ts, structured: it.structured };
        try {
          window.attachArchRewind && window.attachArchRewind(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchEdit && window.attachArchEdit(w, _a, () => beginEdit(it.key, null, _a));
        } catch (e) {
        }
        try {
          window.attachArchBranchBtn && window.attachArchBranchBtn(w, _a);
        } catch (e) {
        }
        try {
          window.attachArchDelBtn && window.attachArchDelBtn(w, _a);
        } catch (e) {
        }
      } else {
        try {
          window.attachEdit && window.attachEdit(w, it.rewindId, () => beginEdit(it.key, it.rewindId));
        } catch (e) {
        }
        try {
          window.attachBranchBtn && window.attachBranchBtn(w, it.rewindId);
        } catch (e) {
        }
        try {
          window.attachRetry && window.attachRetry(w, ask ? [{ at: ask.at, text: ask.text }] : []);
        } catch (e) {
        }
        try {
          window.attachDelBtn && window.attachDelBtn(w, it.rewindId, it.ts);
        } catch (e) {
        }
      }
      try {
        const _ma = Array.isArray(it.atts) ? it.atts.filter((a) => a && a.path) : [];
        window.attachCopyBtn && window.attachCopyBtn(w, void 0, _ma.length ? () => _ma : void 0);
      } catch (e) {
      }
    }, [it.rewindId, it.ts, it.key, ask && ask.at, ask && ask.text, it.archived, it.segId, it.segLocal, it.structured]);
    const editing = (() => {
      try {
        const e = getEdit();
        return !!e && e.key === it.key;
      } catch (e) {
        return false;
      }
    })();
    const isWhale = who === "\u5C0F\u9CB8";
    const cls = (isWhale ? "msg whale whaleSelf" : "msg mate mateSelf") + (it.edited ? " edited" : "") + (editing ? " editing" : "");
    const color = mateColorOf(who);
    const colorStyle = color && color !== "#e6e6e6" ? { "--whoC": color } : void 0;
    return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)(
      "div",
      {
        className: cls,
        ref: wrap,
        "data-who-name": isWhale ? void 0 : who,
        style: colorStyle,
        "data-rewind-id": it.rewindId == null ? void 0 : String(it.rewindId),
        "data-at": it.rewindId == null ? void 0 : String(it.rewindId),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "role", children: [
            who,
            it.spectator ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "specTag", children: "\u65C1\u89C2" }) : null,
            it.tag ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "interjectTag", children: it.tag }) : null
          ] }),
          editing ? /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)(import_jsx_runtime5.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MessageAttachments, { attachments: it.atts }),
            /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(EditArea, { text: bubbles.join("\n\n"), at: it.rewindId, msgAt: it.ts })
          ] }) : /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(import_jsx_runtime5.Fragment, { children: bubbles.length ? bubbles.map((t, i) => i === 0 ? /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "bubble md", children: [
            /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MessageAttachments, { attachments: it.atts }),
            /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MdDiv, { text: t })
          ] }, "b0") : /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MdDiv, { className: "bubble cont", text: t }, "b" + i)) : Array.isArray(it.atts) && it.atts.length ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "bubble", children: /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MessageAttachments, { attachments: it.atts }) }) : /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(MessageAttachments, { attachments: it.atts }) })
        ]
      }
    );
  }

  // src-ui/ThinkBlock.jsx
  var import_react8 = __toESM(require_react());

  // src-ui/useOpen.js
  var import_react6 = __toESM(require_react());
  var listeners2 = /* @__PURE__ */ new Map();
  function closeOpenKeys(keys) {
    let n = 0;
    for (const k of keys) {
      openMap.set(k, false);
      const subs2 = listeners2.get(k);
      if (subs2) for (const fn of subs2) {
        try {
          fn(false);
        } catch (e) {
        }
      }
      n++;
    }
    return n;
  }
  function useOpen(key, defaultOpen) {
    const [open, setOpen] = (0, import_react6.useState)(() => {
      if (openMap.has(key)) return openMap.get(key) === true;
      return Boolean(defaultOpen);
    });
    (0, import_react6.useEffect)(() => {
      let subs2 = listeners2.get(key);
      if (!subs2) {
        subs2 = /* @__PURE__ */ new Set();
        listeners2.set(key, subs2);
      }
      subs2.add(setOpen);
      return () => {
        subs2.delete(setOpen);
        if (!subs2.size) listeners2.delete(key);
      };
    }, [key]);
    const onToggle = (0, import_react6.useCallback)(
      (e) => {
        const el = e && e.currentTarget;
        const v = Boolean(el && el.open);
        openMap.set(key, v);
        setOpen(v);
      },
      [key]
    );
    return [open, onToggle];
  }
  function closeSelfOnContentClick(e) {
    try {
      const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
      if (sel && !sel.isCollapsed && String(sel.toString() || "").trim()) return;
      const tgt = e?.target;
      if (tgt && tgt.closest && tgt.closest("summary")) return;
      const host = e?.currentTarget?.closest?.("details");
      if (!host || !host.open) return;
      e.stopPropagation?.();
      host.removeAttribute("open");
    } catch (err) {
    }
  }

  // src-ui/GrayText.jsx
  var import_react7 = __toESM(require_react());
  var import_jsx_runtime6 = __toESM(require_jsx_runtime());
  function peekOf(text) {
    const flat = String(text || "").replace(/\s+/g, " ").trim();
    if (!flat) return "";
    return thinkPeek(flat);
  }
  var GrayPeek = (0, import_react7.memo)(function GrayPeek2({ text, className }) {
    const t = peekOf(text);
    if (!t) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: className || "hubpeek", title: t, children: t });
  });
  var ThinkMeta = (0, import_react7.memo)(function ThinkMeta2({ body }) {
    const n = String(body || "").length;
    if (!n) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "thinkMeta", children: n + " \u5B57" });
  });

  // src-ui/ThinkBlock.jsx
  var import_jsx_runtime7 = __toESM(require_jsx_runtime());
  function titleOf(text) {
    const flat = String(text || "").replace(/\s+/g, " ").trim();
    if (!flat) return "";
    try {
      if (typeof window.thinkTitleOf === "function") {
        const t = String(window.thinkTitleOf(flat) || "");
        if (t) return t;
      }
    } catch (e) {
    }
    return flat.slice(0, 60);
  }
  function ThinkBlock({ it }) {
    const [open, onToggle] = useOpen(it.key, false);
    const title = (0, import_react8.useMemo)(() => titleOf(it.text), [it.text]);
    const cls = "think" + (it.running ? " thinking-now" : "") + (it.isLive ? "" : " thinkPast");
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("details", { className: cls, open, onToggle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("summary", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "thinkTitle", children: title }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ThinkMeta, { body: it.text })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "thinkBody", onClick: closeSelfOnContentClick, children: String(it.text || "") })
    ] });
  }

  // src-ui/WorkerCard.jsx
  var import_react10 = __toESM(require_react());
  var import_react_dom = __toESM(require_react_dom());

  // src-ui/sharedTick.js
  var import_react9 = __toESM(require_react());
  var subs = /* @__PURE__ */ new Set();
  var timer = null;
  function beat() {
    if (document.hidden) return;
    for (const fn of subs) {
      try {
        fn();
      } catch {
      }
    }
  }
  function ensure() {
    if (timer || !subs.size) return;
    timer = setInterval(beat, 1e3);
  }
  function release() {
    if (!subs.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  }
  function useSharedTick(active = true) {
    const [tick, setTick] = (0, import_react9.useState)(0);
    (0, import_react9.useEffect)(() => {
      if (!active) return void 0;
      const fn = () => setTick((x) => x + 1);
      subs.add(fn);
      ensure();
      return () => {
        subs.delete(fn);
        release();
      };
    }, [active]);
    return tick;
  }

  // src-ui/WorkerCard.jsx
  var import_jsx_runtime8 = __toESM(require_jsx_runtime());
  var PREFIX = { mail: "  \u2709 ", start: "  \u25B6 " };
  function isToolStep(s) {
    return Boolean(s && typeof s === "object" && s.tool);
  }
  function isTextStep(s) {
    return Boolean(s && typeof s === "object" && (s.kind === "delta" || s.kind === "think") && (s.text != null || s.t));
  }
  var TEXT_STEP_TITLE = { delta: "\u5979\u8BF4\u7684\u8BDD", think: "\u5979\u7684\u601D\u8003", note: "\u5979\u6700\u540E\u7684\u6C47\u62A5" };
  function TextStep({ s, idx, uid }) {
    const kind = String(s && s.kind || "delta");
    const key = "wt-" + uid + "-" + idx + "-" + kind;
    const [open, onToggle] = useOpen(key, false);
    const body = String(s && (s.text != null ? s.text : s.t) || "");
    const trunc = Boolean(s && s.truncated);
    const title = TEXT_STEP_TITLE[kind] || "\u5185\u5BB9";
    return /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("details", { className: "wstep wtext", open, onToggle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("summary", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: "wsname", children: title }),
        trunc ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: "wsstat err", children: "\u5DF2\u622A\u65AD" }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("pre", { children: body })
    ] });
  }
  function StepCard({ s, idx, uid }) {
    const key = "ws-" + uid + "-" + idx;
    const [open, onToggle] = useOpen(key, false);
    const name = String(s.title || s.tool || "\u5DE5\u5177");
    const ok = s.ok !== false;
    const dur = fmtDur(Number(s.ms) || 0);
    const status = (ok ? "\u5B8C\u6210" : "\u5931\u8D25") + (dur ? " \xB7 " + dur : "");
    const body = (0, import_react10.useMemo)(() => {
      let out = "";
      const args = String(s.args || "").trim();
      out += args ? "\u53C2\u6570\uFF1A" + args : "\uFF08\u65E0\u53C2\u6570\uFF09";
      const o = String(s.output || "");
      if (o.trim()) out += "\n--- output ---\n" + o;
      return out;
    }, [s.args, s.output]);
    return /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("details", { className: "wstep", open, onToggle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("summary", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: "wsname", children: name }),
        /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: ok ? "wsstat ok" : "wsstat err", children: status })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("pre", { children: body })
    ] });
  }
  function WorkerCard({ it, onStop }) {
    const [open, onToggle] = useOpen(it.key, false);
    const closeDrawer = () => {
      try {
        const host = document.querySelector('details.wcard[data-wid="' + String(it.id || "").replace(/"/g, "") + '"]');
        if (host && host.open) host.removeAttribute("open");
        else {
          try {
            onToggle({ currentTarget: { open: false } });
          } catch (e) {
          }
        }
      } catch (e) {
      }
    };
    (0, import_react10.useEffect)(() => {
      if (!open) return void 0;
      const onKey = (e) => {
        if (e.key === "Escape") closeDrawer();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open]);
    const running = it.status === "run";
    const sharedBeat = useSharedTick(running && !!it.startedAt);
    const [, tick] = (0, import_react10.useState)(0);
    (0, import_react10.useEffect)(() => {
      if (sharedBeat) tick((x) => x + 1);
    }, [sharedBeat]);
    const steps = Array.isArray(it.steps) ? it.steps : [];
    const st = (0, import_react10.useMemo)(() => {
      if (it.status === "ok") return { txt: "\u56DE\u6765\u4E86", cls: "status ok" };
      if (it.status === "err") return { txt: "\u6CA1\u5E72\u6210", cls: "status err" };
      if (it.status === "stopped") return { txt: "\u505C\u4E86", cls: "status stopped" };
      if (it.status === "interrupted") return { txt: "\u4E2D\u65AD\u4E86\uFF08\u7A0B\u5E8F\u91CD\u542F\u8FC7\uFF09", cls: "status stopped" };
      return { txt: "\u5E72\u6D3B\u4E2D\u2026", cls: "status run" };
    }, [it.status]);
    const body = (0, import_react10.useMemo)(() => {
      const lines = steps.map((x) => (PREFIX[x && x.kind] || "  \xB7 ") + String(x && x.t || ""));
      if (it.note) lines.push("  \u21E2 " + String(it.note).replace(/\n/g, " "));
      return lines.join("\n");
    }, [steps, it.note]);
    const toolSteps = (0, import_react10.useMemo)(() => steps.filter(isToolStep), [steps]);
    const textSteps = (0, import_react10.useMemo)(() => steps.filter(isTextStep), [steps]);
    const useDrawers = toolSteps.length > 0 || textSteps.length > 0;
    const sawThink = steps.some((s) => s && s.kind === "think");
    const dur = it.startedAt ? fmtDur((it.endedAt || (running ? Date.now() : 0)) - it.startedAt) : "";
    const cnt = (steps.length ? " \xB7 " + steps.length + " \u6B65" : "") + (Number(it.rounds) || Number(it.tools) ? " \xB7 " + (it.rounds || 0) + "\u8F6E/" + (it.tools || 0) + "\u6B21\u5DE5\u5177" : "") + (dur ? " \xB7 " + dur : "");
    const name = "#" + it.id + " " + String(it.name || "");
    return /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("details", { className: "wcard", open, onToggle, "data-wid": it.id || void 0, children: [
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("style", { children: `
        /* \u30102026-11-23\u3011\u8FDB\u5EA6\u4E0D\u518D\u53EA\u7559\u51E0\u5341\u6761\uFF0C\u957F\u6D3B\u53EF\u80FD\u6709\u4E0A\u5343\u884C \u2014\u2014 \u76D2\u5B50\u9650\u9AD8 + \u5185\u90E8\u6EDA\u52A8\uFF0C
         * \u884C\u6570\u4E00\u6761\u4E0D\u5C11\uFF08\u6EDA\u8F6E\u80FD\u770B\u5230\u5168\u90E8\uFF09\uFF0C\u4F46\u4E0D\u4F1A\u628A\u804A\u5929\u533A\u9876\u5F97\u8001\u957F\u3002 */
        details.wcard > pre { max-height: 360px; overflow: auto; }
        details.wcard > summary .status.stopped { color: var(--muted, #9a9a9a); }
        details.wcard > summary .wstop {
          margin-left: auto;
          display: none;
          border: 1px solid var(--line, #2a2a2a);
          background: transparent;
          color: var(--muted, #9a9a9a);
          border-radius: 6px;
          font-size: 11px;
          padding: 1px 7px;
          cursor: pointer;
        }
        details.wcard > summary:hover .wstop { display: inline-block; }
        details.wcard > summary .wstop:hover { color: var(--bad, #d0564a); border-color: var(--bad, #d0564a); }
        /* \u30102026-11-26\u3011\u62BD\u5C49\u5217\u8868\uFF1A\u8DDF\u5DE5\u5177\u5361\u4E00\u6837\u4E00\u884C\u4E00\u683C\uFF0C\u6574\u4F53\u9650\u9AD8\u5185\u90E8\u6EDA\u3002 */
        details.wcard > .wsteps { max-height: 460px; overflow: auto; }
        details.wcard .wstep {
          border-top: 1px solid var(--line, #f0f0f0);
          padding: 2px 0;
        }
        details.wcard .wstep:first-child { border-top: 0; }
        details.wcard .wstep > summary {
          display: flex; align-items: baseline; gap: 8px;
          cursor: pointer; list-style: none;
          font-size: 12.5px;
          padding: 3px 2px;
        }
        details.wcard .wstep > summary::-webkit-details-marker { display: none; }
        details.wcard .wstep > summary:hover .wsname { color: var(--accent); }
        details.wcard .wstep > summary .wsname {
          font-weight: 600; min-width: 0;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        details.wcard .wstep > summary .wsstat {
          margin-left: auto; flex: none;
          opacity: .78; font-size: 11.5px;
        }
        details.wcard .wstep > summary .wsstat.ok { color: var(--ok, #55a86a); }
        details.wcard .wstep > summary .wsstat.err { color: var(--bad, #d0564a); }
        details.wcard .wstep > pre {
          margin: 2px 0 6px 0; padding: 6px 8px;
          max-height: 320px; overflow: auto;
          font-size: 12px; line-height: 1.45;
          white-space: pre-wrap; overflow-wrap: anywhere;
          background: color-mix(in srgb, var(--line, #ddd) 30%, transparent);
          border-radius: 6px;
        }
        /* \u5939\u5728\u62BD\u5C49\u4E4B\u95F4\u7684\u8FC7\u7A0B\u8BDD\uFF1A\u4E00\u884C\u5C0F\u5B57\uFF0C\u522B\u957F\u6210\u5927\u5757 */
        details.wcard .wline {
          margin: 2px 0; padding: 1px 2px;
          font-size: 12px; line-height: 1.5; opacity: .78;
          white-space: pre-wrap; overflow-wrap: anywhere;
        }
        /* \u30101.1.79\u3011\u884C\u5185\u4E0D\u518D\u5C55\u5F00\u8BE6\u60C5\uFF1Adetails \u5F00\u7740\u53EA\u662F\u9009\u4E2D\u4FE1\u53F7\uFF0C\u5185\u5BB9\u533A\u9690\u85CF\uFF08\u771F\u5185\u5BB9\u8D70\u53F3\u4FA7\u62BD\u5C49\uFF09 */
        details.wcard > .wsteps, details.wcard > pre { display: none; }
        /* ===== \u53F3\u4FA7\u8FB9\u680F\u62BD\u5C49\uFF08portal \u5230 body\uFF09===== */
        .wcardDrawerWrap { position: fixed; inset: 0; z-index: 120; }
        .wcardBackdrop {
          position: absolute; inset: 0; width: 100%; height: 100%;
          border: 0; padding: 0; margin: 0; cursor: pointer;
          background: rgba(0,0,0,.38);
        }
        .wcardDrawer {
          position: absolute; top: 0; right: 0; height: 100%;
          width: min(460px, 92vw);
          display: flex; flex-direction: column;
          background: var(--panel, #171a21);
          border-left: 1px solid var(--border, #2a2f3a);
          box-shadow: -12px 0 32px rgba(0,0,0,.35);
          animation: wcardSlideIn .18s ease-out;
        }
        @keyframes wcardSlideIn { from { transform: translateX(24px); opacity: .4; } to { transform: none; opacity: 1; } }
        .wcardDrawerHead {
          display: flex; align-items: center; gap: 10px;
          padding: 12px 14px; border-bottom: 1px solid var(--border, #2a2f3a);
          flex: none;
        }
        .wcardDrawerTitle { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .wcardDrawerHead .status { flex: none; opacity: .85; }
        .wcardDrawerClose {
          margin-left: auto; flex: none;
          border: 1px solid var(--line, #2a2a2a); background: transparent;
          color: var(--muted, #9a9a9a); border-radius: 6px;
          font-size: 12px; padding: 2px 9px; cursor: pointer;
        }
        .wcardDrawerClose:hover { color: var(--text, #eee); }
        .wcardDrawer .wsteps { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 12px 16px; }
        .wcardDrawer .wstep {
          border-top: 1px solid var(--line, #f0f0f0); padding: 2px 0;
        }
        .wcardDrawer .wstep:first-child { border-top: 0; }
        .wcardDrawer .wstep > summary {
          display: flex; align-items: baseline; gap: 8px;
          cursor: pointer; list-style: none; font-size: 12.5px; padding: 3px 2px;
        }
        .wcardDrawer .wstep > summary::-webkit-details-marker { display: none; }
        .wcardDrawer .wstep > summary:hover .wsname { color: var(--accent); }
        .wcardDrawer .wstep > summary .wsname {
          font-weight: 600; min-width: 0;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .wcardDrawer .wstep > summary .wsstat { margin-left: auto; flex: none; opacity: .78; font-size: 11.5px; }
        .wcardDrawer .wstep > summary .wsstat.ok { color: var(--ok, #55a86a); }
        .wcardDrawer .wstep > summary .wsstat.err { color: var(--bad, #d0564a); }
        .wcardDrawer .wstep > pre {
          margin: 2px 0 6px 0; padding: 6px 8px;
          max-height: 320px; overflow: auto;
          font-size: 12px; line-height: 1.45;
          white-space: pre-wrap; overflow-wrap: anywhere;
          background: color-mix(in srgb, var(--line, #ddd) 30%, transparent);
          border-radius: 6px;
        }
        .wcardDrawer .wline {
          margin: 2px 0; padding: 1px 2px;
          font-size: 12px; line-height: 1.5; opacity: .78;
          white-space: pre-wrap; overflow-wrap: anywhere;
        }
        .wcardDrawer .wplain {
          flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 12px 14px;
          font-size: 12.5px; line-height: 1.55;
          white-space: pre-wrap; overflow-wrap: anywhere;
        }
      ` }),
      /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)(
        "summary",
        {
          title: "\u70B9\u51FB\u5728\u53F3\u4FA7\u6253\u5F00\u5979\u7684\u5DE5\u4F5C\u60C5\u51B5",
          onClick: (e) => {
            if (e.currentTarget.closest("details")?.open) return;
            try {
              document.querySelectorAll("details.wcard[open]").forEach((d) => d.removeAttribute("open"));
            } catch (err) {
            }
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: "name", children: name }),
            /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: st.cls, children: st.txt + cnt }),
            running && onStop ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(
              "button",
              {
                type: "button",
                className: "wstop",
                title: "\u505C\u6389\u8FD9\u4E2A worker\uFF08\u5979\u624B\u4E0A\u7684\u547D\u4EE4\u4F1A\u7ACB\u523B\u65AD\uFF09",
                onClick: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onStop(String(it.id));
                },
                children: "\u2715 \u505C\u6389"
              }
            ) : null
          ]
        }
      ),
      open && (0, import_react_dom.createPortal)(
        /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("div", { className: "wcardDrawerWrap", role: "dialog", "aria-label": name + " \u7684\u5DE5\u4F5C\u60C5\u51B5", children: [
          /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("button", { type: "button", className: "wcardBackdrop", "aria-label": "\u5173\u95ED", onClick: closeDrawer }),
          /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("aside", { className: "wcardDrawer", children: [
            /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("div", { className: "wcardDrawerHead", children: [
              /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: "wcardDrawerTitle", children: name }),
              /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { className: st.cls, children: st.txt + cnt }),
              /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("button", { type: "button", className: "wcardDrawerClose", onClick: closeDrawer, title: "\u5173\u95ED\uFF08Esc \u4E5F\u884C\uFF09", children: "\u2715" })
            ] }),
            useDrawers ? /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("div", { className: "wsteps", children: [
              steps.map((s, i) => {
                if (isToolStep(s)) return /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(StepCard, { s, idx: i, uid: String(it.key || it.id || "") }, i);
                if (isTextStep(s)) return /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(TextStep, { s, idx: i, uid: String(it.key || it.id || "") }, i);
                return /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("pre", { className: "wline", children: ((PREFIX[s && s.kind] || "  \xB7 ") + String(s && s.t || "")).trim() }, i);
              }),
              !sawThink ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("pre", { className: "wline", children: "  \u25D4 \u672C\u8F6E\u65E0\u601D\u8003\u5185\u5BB9" }) : null,
              it.note ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(TextStep, { s: { kind: "note", text: String(it.note), truncated: false }, idx: steps.length, uid: String(it.key || it.id || "") }) : null
            ] }) : /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("pre", { className: "wplain", children: body || "  \uFF08\u8FD8\u6CA1\u8F93\u51FA\u4EFB\u4F55\u8FDB\u5EA6\uFF1A\u5979\u53EF\u80FD\u521A\u8D77\u8DD1\uFF09" })
          ] })
        ] }),
        document.body
      )
    ] });
  }

  // src-ui/TeamBar.jsx
  var import_react11 = __toESM(require_react());
  var import_jsx_runtime9 = __toESM(require_jsx_runtime());
  async function teamStopWorker(sid, wid) {
    try {
      await fetch("/api/team/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: sid, wid })
      });
    } catch {
    }
  }
  function TeamBar({ sid, items }) {
    const [ws, setWs] = (0, import_react11.useState)([]);
    const aliveRef = (0, import_react11.useRef)(true);
    const curSidRef = (0, import_react11.useRef)(sid);
    (0, import_react11.useEffect)(() => {
      curSidRef.current = sid;
    }, [sid]);
    (0, import_react11.useEffect)(() => {
      aliveRef.current = true;
      const mySid = sid;
      let timer2 = null;
      const poll = async () => {
        if (!aliveRef.current) return;
        try {
          const r = await fetch("/api/team/workers?sessionId=" + encodeURIComponent(String(mySid || "")));
          const j = await r.json();
          if (!aliveRef.current) return;
          if (String(curSidRef.current || "") !== String(mySid || "")) return;
          const list = Array.isArray(j && j.workers) ? j.workers : [];
          setWs(list);
          timer2 = setTimeout(poll, list.some((w) => w && w.status === "running") ? 3e3 : 1e4);
        } catch {
          if (aliveRef.current) timer2 = setTimeout(poll, 8e3);
        }
      };
      if (sid) poll();
      return () => {
        aliveRef.current = false;
        if (timer2) clearTimeout(timer2);
      };
    }, [sid]);
    (0, import_react11.useEffect)(() => {
      setWs([]);
    }, [sid]);
    const running = ws.filter((w) => w && w.status === "running");
    const extra = running;
    const onStop = (wid) => {
      teamStopWorker(sid, wid);
    };
    const jumpToLatest = () => {
      try {
        const el = document.getElementById("log");
        if (el) el.scrollTop = el.scrollHeight;
      } catch {
      }
    };
    const [collapsed, setCollapsed] = (0, import_react11.useState)(true);
    const onToggleCollapse = () => setCollapsed((v) => !v);
    if (!running.length && !extra.length) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "teamBar", "data-team-sid": String(sid || ""), children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("style", { children: `
        /* \u30102026-11-16 \u4E3B\u4EBA\u6F84\u6E05\u3011\u4E0D\u8981 sticky \u2014\u2014 \u5B83\u5C31\u662F\u6D41\u91CC\u7684\u6700\u540E\u4E00\u5757\u3002
         * \u300C\u548C\u6B63\u5E38\u67DC\u5B50\u4E00\u6837\u6B63\u5E38\u663E\u793A\uFF0C\u53EA\u662F\u56FA\u5B9A\u663E\u793A\u5728\u6240\u6709\u6D88\u606F\u4E0E\u5DE5\u5177\u8C03\u7528\u663E\u793A\u4E0B\u9762\u300D\u3002
         * \u4E00\u65E6 sticky\uFF0C\u5B83\u5C31\u4F1A\u6D6E\u5728\u65E7\u6D88\u606F\u4E0A\u9762\u8DDF\u7740\u6EDA\u8F6E\u8D70\uFF0C\u90A3\u662F\u4E3B\u4EBA\u660E\u786E\u4E0D\u8981\u7684\u3002 */
        .teamBar {
          position: static;
          max-width: 100%; min-width: 0; box-sizing: border-box;
          padding-top: 2px;
          /*
           * \u30102026-11-15 \u4FEE\xB7\u90A3\u5757\u9ED1\u5E95\uFF08\u4E3B\u4EBA\u622A\u56FE\uFF1A\u2691 \u90A3\u6761\u4E0B\u9762\u6A2A\u7740\u4E00\u6761\u9ED1\u5E26\uFF09\u3011
           *
           * \u4E0A\u4E00\u7248\u5728\u8FD9\u91CC\u94FA\u4E86\u4E00\u6761 linear-gradient \u60F3\u7ED9\u8D34\u5E95\u906E\u7F69\uFF0C
           * \u7ED3\u679C\uFF1A\u58C1\u7EB8\u4E3B\u9898\u4E0B --bg \u662F**\u534A\u900F\u660E**\u7684 rgba\uFF08body.wall \u91CC --bg \u88AB\u6539\u6210
           * rgba(var(--bg-rgb), var(--surface))\uFF09\uFF0C\u53E0\u5728\u56FE\u7247\u4E0A\u5C31\u662F\u4E00\u5927\u5757\u810F\u516E\u516E\u7684\u6DF1\u8272\uFF1B
           * \u800C\u4E14\u8FD9\u6761\u6E10\u53D8\u94FA\u6EE1\u4E86\u6574\u5757 .teamBar \u7684\u5BBD\u5EA6\uFF0C\u6BD4\u6D88\u606F\u680F\u8FD8\u5BBD\u3002
           *
           * \u73B0\u5728\uFF1A**\u4E0D\u52A0\u4EFB\u4F55\u5E95\u8272**\u3002\u8D34\u5E95\u906E\u6321\u4EA4\u7ED9\u6BCF\u5F20\u5361\u81EA\u5DF1\u7684\u80CC\u666F\uFF08WorkerCard \u672C\u6765\u5C31\u6709\uFF09\uFF0C
           * \u4E2D\u95F4\u7684\u7A7A\u9699\u900F\u51FA\u58C1\u7EB8\u624D\u662F\u5BF9\u7684 \u2014\u2014 \u4E3B\u4EBA\u8981\u7684\u662F"\u5361\u7247\u8D34\u5E95"\uFF0C\u4E0D\u662F"\u4E00\u6761\u9ED1\u6761\u8D34\u5E95"\u3002
           * \uFF08\u6CE8\u610F\uFF1ACSS \u6CE8\u91CA\u91CC\u4E0D\u8981\u51FA\u73B0\u53CD\u5F15\u53F7\uFF0C\u4F1A\u622A\u65AD\u5916\u5C42\u7684\u6A21\u677F\u5B57\u7B26\u4E32\u3002\uFF09
           */
          background: none;
        }
        .teamBar .teamHint {
          /* \u30102026-11-16\u3011\u539F\u6765\u8FD9\u91CC\u662F sticky; top:0 \u2014\u2014 \u5728\u6D41\u91CC\u5B83\u4F1A\u8BA9\u6309\u94AE
           * \u7C98\u5728\u804A\u5929\u533A\u9876\u90E8\uFF08\u6B63\u662F\u300C\u8DDF\u7740\u6EDA\u8F6E\u8D70\u300D\u7684\u53E6\u4E00\u4E2A\u6765\u6E90\uFF09\u3002\u53BB\u6389\u3002 */
          position: static;
          margin: 4px 0 6px 0;
          padding: 4px 12px;
          font-size: 12px;
          color: var(--warn, #d8a13a);
          background: color-mix(in srgb, var(--warn, #d8a13a) 10%, transparent);
          border: 1px solid color-mix(in srgb, var(--warn, #d8a13a) 35%, transparent);
          border-radius: 999px;
          width: fit-content; max-width: 100%;
          cursor: pointer;
          backdrop-filter: blur(4px);
          /* \u6536\u8D77/\u5C55\u5F00\u7684\u7BAD\u5934\u8DDF\u7740\u8D70\uFF0C\u8BA9\u4E3B\u4EBA\u770B\u5F97\u51FA\u8FD9\u9897\u80FD\u70B9 */
          display: inline-flex; align-items: center; gap: 5px;
        }
        .teamBar .teamHint .caret { font-size: 10px; opacity: .75; }
        /* \u5361\u7247\u5217\u8868\uFF1A\u8D34\u5E95\u65F6\u6700\u591A\u5360\u534A\u5C4F\uFF0C\u591A\u4E86\u5728\u5185\u90E8\u6EDA \u2014\u2014
         * \u4E0D\u8FD9\u6837\u7684\u8BDD\uFF0C\u4E09\u5F20\u5361\u4E00\u8D77\u8D34\u5E95\u5C31\u628A\u6B63\u6587\u5168\u906E\u4F4F\u4E86\u3002 */
        .teamBar .teamTail {
          margin: 2px 0 8px 0;
          max-width: 100%; min-width: 0;
          max-height: 42vh; overflow-y: auto;
          overscroll-behavior: contain;
        }
        /* \u91CC\u9762\u7684 worker \u5361\u4E00\u5F8B\u4E0D\u8BB8\u8D85\u51FA\u6D88\u606F\u680F */
        .teamBar .teamTail details.wcard,
        .teamBar .teamTail details.wcard > summary,
        .teamBar .teamTail details.wcard > pre {
          max-width: 100%; min-width: 0; box-sizing: border-box;
          overflow-wrap: anywhere;
        }
      ` }),
      running.length || extra.length ? /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)(
        "button",
        {
          type: "button",
          className: "teamHint",
          onClick: onToggleCollapse,
          onDoubleClick: jumpToLatest,
          title: collapsed ? "\u70B9\u4E00\u4E0B\u5C55\u5F00\u5B50Agent \u7684\u5E72\u6D3B\u6D41\u6C34\uFF08\u53CC\u51FB\u6EDA\u5230\u6700\u65B0\uFF09" : "\u70B9\u4E00\u4E0B\u6536\u8D77\uFF08\u53CC\u51FB\u6EDA\u5230\u6700\u65B0\uFF09",
          children: [
            running.length ? "\u2691 " + running.length + " \u4E2A\u5728\u540E\u53F0\u5E72\u6D3B\u2026" : "\u2691 " + extra.length + " \u4E2A\u5B50Agent \u7684\u5E72\u6D3B\u6D41\u6C34\u2026",
            /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("span", { className: "caret", children: collapsed ? "\u25B8" : "\u25BE" })
          ]
        }
      ) : null,
      !collapsed && extra.length ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("div", { className: "teamTail", children: extra.map((w) => /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
        WorkerCard,
        {
          it: {
            key: "team-" + w.id,
            id: String(w.id),
            name: String(w.name || ""),
            status: "run",
            steps: (Array.isArray(w.progress) ? w.progress : []).map((p) => ({ kind: "step", t: String(p && p.line || "") })),
            note: String(w.said || ""),
            startedAt: Number(w.startedAt) || 0,
            endedAt: 0,
            rounds: Number(w.rounds) || 0,
            tools: Number(w.tools) || 0
          },
          onStop
        },
        "team-" + w.id
      )) }) : null
    ] });
  }

  // src-ui/SysNote.jsx
  var import_react12 = __toESM(require_react());
  var import_jsx_runtime10 = __toESM(require_jsx_runtime());
  function SysNote({ it, sid }) {
    const acts = Array.isArray(it.actions) ? it.actions : [];
    if ((it.process === true || it._process === true) && isQuietProcessEnabled()) return null;
    const isProcess = false;
    const [open, setOpen] = (0, import_react12.useState)(false);
    const fullText = String(it.text || "").replace(/^[\s\u3000]+|[\s\u3000]+$/g, "");
    const oneLine = (() => {
      const flat = fullText.replace(/\s+/g, " ").trim();
      return flat.length > 60 ? flat.slice(0, 60) + "\u2026" : flat;
    })();
    const shown = isProcess && !open ? oneLine : fullText;
    return /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("div", { className: "sysnote", children: [
      /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("span", { children: shown }),
      isProcess && fullText.replace(/\s+/g, " ").trim().length > 60 ? /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("button", { type: "button", className: "sysnoteBtn", onClick: () => setOpen((v) => !v), children: open ? "\u6536\u8D77" : "\u5C55\u5F00" }) : null,
      acts.map((a, i) => /* @__PURE__ */ (0, import_jsx_runtime10.jsx)(
        "button",
        {
          type: "button",
          className: "sysnoteBtn",
          onClick: (e) => {
            try {
              a.onClick && a.onClick(e.currentTarget);
            } catch (err) {
            }
          },
          children: String(a.label || "\u786E\u5B9A")
        },
        "a" + i
      ))
    ] });
  }

  // src-ui/CsumBar.jsx
  var import_react13 = __toESM(require_react());
  var import_jsx_runtime11 = __toESM(require_jsx_runtime());
  function CsumBar({ it, sid }) {
    const [open, setOpen] = (0, import_react13.useState)(false);
    const [rawOpen, setRawOpen] = (0, import_react13.useState)(false);
    const [rawText, setRawText] = (0, import_react13.useState)("");
    const [rawOff, setRawOff] = (0, import_react13.useState)(0);
    const [rawTotal, setRawTotal] = (0, import_react13.useState)(0);
    const [rawDone, setRawDone] = (0, import_react13.useState)(true);
    const [rawErr, setRawErr] = (0, import_react13.useState)("");
    const [busy, setBusy] = (0, import_react13.useState)(false);
    const seg = String(it.seg || "");
    const fullText = String(it.text || "").replace(/^[\s　]+|[\s　]+$/g, "");
    async function loadRaw(off) {
      if (!sid || !seg || busy) return;
      setBusy(true);
      setRawErr("");
      try {
        const r = await fetch("/api/csum-text?sid=" + encodeURIComponent(sid) + "&seg=" + encodeURIComponent(seg) + "&off=" + off + "&n=60000");
        const j = await r.json();
        if (!j || !j.ok) {
          setRawErr(String(j && j.error || "\u8BFB\u4E0D\u5230\u539F\u6587"));
          setRawDone(true);
          return;
        }
        setRawText((prev) => off > 0 ? prev + j.text : j.text);
        setRawOff(Number(j.off) + Number(j.n));
        setRawTotal(Number(j.total) || 0);
        setRawDone(!!j.done);
      } catch (e) {
        setRawErr("\u62C9\u539F\u6587\u5931\u8D25\uFF1A" + String(e && e.message || e));
      } finally {
        setBusy(false);
      }
    }
    return /* @__PURE__ */ (0, import_jsx_runtime11.jsxs)("div", { className: "sysnote csumbar", children: [
      /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("span", { children: "\u3010\u8FD9\u6BB5\u5BF9\u8BDD\u5DF2\u538B\u7F29\u3011\u53BB\u6389\u4E86\u66F4\u65E9\u7684\u6765\u56DE\uFF0C\u53EA\u7559\u4E0B\u9762\u8FD9\u4EFD\u6458\u8981\u5728\u4E0A\u4E0B\u6587\u91CC" }),
      /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("button", { type: "button", className: "sysnoteBtn", onClick: () => setOpen((v) => !v), children: open ? "\u6536\u8D77\u6458\u8981" : "\u770B\u6458\u8981" }),
      seg ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)(
        "button",
        {
          type: "button",
          className: "sysnoteBtn",
          onClick: () => {
            const next = !rawOpen;
            setRawOpen(next);
            if (next && rawOff === 0) loadRaw(0);
          },
          children: rawOpen ? "\u6536\u8D77\u539F\u6587" : "\u770B\u539F\u6587\uFF08\u5B58\u6863\uFF09"
        }
      ) : null,
      open ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("div", { className: "csumtext", children: fullText }) : null,
      rawOpen ? /* @__PURE__ */ (0, import_jsx_runtime11.jsxs)("div", { className: "csumtext", children: [
        rawErr ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("div", { children: rawErr }) : null,
        !rawErr && rawText ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("pre", { children: rawText }) : null,
        !rawErr && !rawDone ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("button", { type: "button", className: "sysnoteBtn", onClick: () => loadRaw(rawOff), disabled: busy, children: busy ? "\u62C9\u53D6\u4E2D\u2026" : "\u7EE7\u7EED\u5F80\u4E0B\u770B\uFF08\u5DF2\u770B " + rawOff + " / " + rawTotal + " \u5B57\uFF09" }) : null,
        !rawErr && rawDone && rawText ? /* @__PURE__ */ (0, import_jsx_runtime11.jsxs)("div", { children: [
          "\u2014\u2014 \u539F\u6587\u5230\u6B64\u4E3A\u6B62\uFF08\u5171 ",
          rawTotal,
          " \u5B57\uFF09"
        ] }) : null
      ] }) : null
    ] });
  }

  // src-ui/FileCard.jsx
  var import_react14 = __toESM(require_react());
  var import_jsx_runtime12 = __toESM(require_jsx_runtime());
  function fileUrl(f, download) {
    if (f.fkey) return "/api/attach/outbox-out?key=" + encodeURIComponent(f.fkey) + (download ? "&download=1" : "");
    const p = String(f.path || "");
    if (!p) return "";
    return "/api/attach/raw?path=" + encodeURIComponent(p) + (download ? "&download=1" : "");
  }
  function iconOf(k, name) {
    if (k === "video") return "\u{1F3AC}";
    if (k === "image") return "\u{1F5BC}";
    if (k === "audio") return "\u{1F3B5}";
    if (k === "pdf") return "\u{1F4D5}";
    if (k === "text") return "\u{1F4DD}";
    const ext = String(name || "").split(".").pop().toLowerCase();
    if (ext === "zip" || ext === "rar" || ext === "7z") return "\u{1F5DC}";
    return "\u{1F4C4}";
  }
  function looksVoice(f) {
    const p = String(f.path || "").replace(/\\/g, "/");
    return /(^|\/)(say_|voice_)[^/]*\.(mp3|m4a|wav|ogg|aac)$/i.test(p) || /[/\\]voice[/\\][^/\\]*\.(mp3|m4a|wav|ogg|aac)$/i.test(p) || /_v[0-9]+_[^/]*\.(mp3|m4a|wav|ogg|aac)$/i.test(p);
  }
  function VoiceRow({ f }) {
    const url = fileUrl(f, false);
    const dl = fileUrl(f, true);
    return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "msgVoice", children: /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(Vbub, { url, dl, name: String(f.name || "\u8BED\u97F3") }) });
  }
  function Vbub({ url, dl, name }) {
    const au = (0, import_react14.useRef)(null);
    const [dur, setDur] = (0, import_react14.useState)(0);
    const [left, setLeft] = (0, import_react14.useState)(0);
    const [playing, setPlaying] = (0, import_react14.useState)(false);
    const [paused, setPaused] = (0, import_react14.useState)(false);
    const secs = (n) => (n > 0 ? Math.max(1, Math.round(n)) : "\u2013") + "\u2033";
    const toggle = () => {
      const a = au.current;
      if (!a) return;
      if (a.paused) {
        try {
          document.querySelectorAll(".vbub audio").forEach((x) => {
            if (x !== a && !x.paused) {
              try {
                x.pause();
              } catch (e) {
              }
            }
          });
          a.play();
        } catch (e) {
        }
      } else {
        try {
          a.pause();
        } catch (e) {
        }
      }
    };
    const pct = dur > 0 ? Math.min(100, (dur - left) / dur * 100) : 0;
    return /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)(
      "div",
      {
        className: "vbub" + (playing ? " playing" : "") + (paused ? " paused" : ""),
        title: "\u70B9\u4E00\u4E0B\u542C\uFF0C\u518D\u70B9\u4E00\u4E0B\u505C",
        onClick: toggle,
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "vwave", children: [0, 1, 2, 3, 4].map((i) => /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("i", {}, i)) }),
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("span", { className: "vsec", children: left > 0 ? secs(left) : secs(dur) }),
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("span", { className: "vtag", children: "\u8BED\u97F3" }),
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
            "a",
            {
              className: "vdl",
              href: dl,
              download: name,
              title: "\u5B58\u4E0B\u6765",
              onClick: (e) => e.stopPropagation(),
              children: "\u2193"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "vprog", children: /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("b", { style: { width: pct + "%" } }) }),
          /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
            "audio",
            {
              ref: au,
              preload: "metadata",
              src: url,
              style: { display: "none" },
              onLoadedMetadata: (e) => {
                const d = e.currentTarget.duration;
                setDur(Number.isFinite(d) ? d : 0);
              },
              onTimeUpdate: (e) => {
                const a = e.currentTarget;
                if (!a.duration) return;
                setDur(a.duration);
                setLeft(a.duration - a.currentTime);
              },
              onPlay: () => {
                setPlaying(true);
                setPaused(false);
              },
              onPause: (e) => {
                setPlaying(false);
                if (!e.currentTarget.ended) setPaused(true);
              },
              onEnded: (e) => {
                setPlaying(false);
                setPaused(false);
                setLeft(0);
                const d = e.currentTarget.duration;
                setDur(Number.isFinite(d) ? d : 0);
              }
            }
          )
        ]
      }
    );
  }
  function ImageCard({ f }) {
    const url = fileUrl(f, false);
    const size = fmtSize(f.size);
    return (
      /* data-xy-*：她单独发出的文件卡也算「消息里的附件」——拖选 Ctrl+C 时 index.html
       * 靠它认出选区并把真文件写进剪贴板（2026-12-28）。f.path 空、只有 outbox key 的
       * 由 index.html 那边按 raw 地址取图兜底（纯文件无路径则如实只给文字）。 */
      /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
        "div",
        {
          className: "fileCard",
          "data-xy-path": String(f.path || ""),
          "data-xy-name": String(f.name || ""),
          "data-xy-kind": String(f.fkind || ""),
          "data-xy-key": String(f.fkey || ""),
          style: { cursor: "zoom-in" },
          title: String(f.name || "") + " \xB7 " + size + "\uFF08\u70B9\u5F00\u770B\u5927\u56FE\uFF09",
          onClick: () => {
            try {
              window.openImgView && window.openImgView(url);
            } catch (e) {
            }
          },
          children: /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
            "img",
            {
              className: "fthumb",
              alt: String(f.name || ""),
              src: url,
              onError: (e) => {
                const im = e.currentTarget;
                const card = im.parentNode;
                if (!card) return;
                try {
                  im.remove();
                  const meta = document.createElement("div");
                  meta.className = "fmeta";
                  const nm = document.createElement("div");
                  nm.className = "fname";
                  nm.textContent = String(f.name || "");
                  const sz = document.createElement("div");
                  sz.className = "fsize";
                  sz.textContent = size + " \xB7 \u6253\u4E0D\u5F00\u4E86";
                  meta.append(nm, sz);
                  const ic = document.createElement("div");
                  ic.className = "fk";
                  ic.textContent = "\u{1F5BC}";
                  card.append(ic, meta);
                } catch (e2) {
                  try {
                    im.style.display = "none";
                  } catch (e3) {
                  }
                }
              }
            }
          )
        }
      )
    );
  }
  function VideoRow({ f }) {
    const url = fileUrl(f, false);
    const dl = fileUrl(f, true);
    const size = fmtSize(f.size);
    const name = String(f.name || "\u89C6\u9891");
    return (
      /* data-xy-*：见 ImageCard（2026-12-28 拖选复制要认出选区里的附件）。 */
      /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)("div", { className: "fileRow vidBox", title: name + " \xB7 " + size, "data-xy-path": String(f.path || ""), "data-xy-name": String(f.name || ""), "data-xy-kind": String(f.fkind || ""), "data-xy-key": String(f.fkey || ""), children: [
        /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
          "video",
          {
            controls: true,
            preload: "metadata",
            src: url,
            playsInline: true,
            onDoubleClick: (e) => {
              const v = e.currentTarget;
              try {
                if (v.requestFullscreen) v.requestFullscreen();
                else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
              } catch (err) {
              }
            }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("a", { className: "vidSave", href: dl, download: name, title: "\u5B58\u4E0B\u6765\uFF1A" + name, children: "\u2193" })
      ] })
    );
  }
  function DownCard({ f }) {
    const url = fileUrl(f, false);
    const dl = fileUrl(f, true);
    const size = fmtSize(f.size);
    const name = String(f.name || "\u6587\u4EF6");
    const openPreview = () => {
      if (typeof window.openFilePreview === "function") window.openFilePreview(url, name);
      else window.open(dl, "_blank");
    };
    return (
      /* data-xy-*：见 ImageCard（2026-12-28 拖选复制要认出选区里的附件）。 */
      /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)(
        "div",
        {
          className: "fileCard",
          role: "button",
          tabIndex: 0,
          onClick: openPreview,
          "data-xy-path": String(f.path || ""),
          "data-xy-name": String(f.name || ""),
          "data-xy-kind": String(f.fkind || ""),
          "data-xy-key": String(f.fkey || ""),
          onKeyDown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openPreview();
            }
          },
          title: name + " \xB7 " + size + "\uFF08\u70B9\u4E00\u4E0B\u770B\u5185\u5BB9\uFF09",
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "fk", children: iconOf(f.fkind, name) }),
            /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)("div", { className: "fmeta", children: [
              /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "fname", children: name }),
              /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("div", { className: "fsize", children: size + " \xB7 \u70B9\u4E00\u4E0B\u770B\u5185\u5BB9" })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(
              "a",
              {
                className: "fdl",
                href: dl,
                download: name,
                title: "\u4E0B\u8F7D\uFF1A" + name,
                onClick: (e) => e.stopPropagation(),
                children: "\u2B07"
              }
            )
          ]
        }
      )
    );
  }
  function FileCardInner({ it }) {
    const f = it || {};
    const isVoice = f.fkind === "audio" && (looksVoice(f) || !f.path) || f.fkind !== "video" && f.fkind !== "image" && looksVoice(f);
    if (isVoice) return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(VoiceRow, { f });
    if (f.fkind === "image") return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(ImageCard, { f });
    if (f.fkind === "video") return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(VideoRow, { f });
    return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(DownCard, { f });
  }
  var FileCard_default = (0, import_react14.memo)(FileCardInner);

  // src-ui/ToolCard.jsx
  var import_react15 = __toESM(require_react());

  // src-ui/hubSub.js
  function hubSubTxt(tools) {
    const list = Array.isArray(tools) ? tools : [];
    const ok = list.filter((x) => x && x.status === "ok").length;
    const err = list.filter((x) => x && x.status === "err").length;
    if (!ok && !err) return "";
    const bits = [];
    if (ok) bits.push(ok + " \u4E2A\u5B8C\u6210");
    if (err) bits.push(err + " \u4E2A\u5931\u8D25");
    return bits.join(" \xB7 ");
  }

  // src-ui/ToolCard.jsx
  var import_jsx_runtime13 = __toESM(require_jsx_runtime());
  function statusText(s, ms) {
    const dur = fmtDur(Number(ms) || 0);
    const tail = dur ? " \xB7 " + dur : "";
    if (s === "ok") return "\u5B8C\u6210" + tail;
    if (s === "err") return "\u5931\u8D25" + tail;
    if (s === "stopped") return "\u4E2D\u65AD";
    return "\u8FD0\u884C\u4E2D\u2026";
  }
  function statusClass(s) {
    if (s === "ok") return "status ok";
    if (s === "err") return "status err";
    if (s === "stopped") return "status stopped";
    return "status warn";
  }
  var SPIN = ["\u280B", "\u2819", "\u2839", "\u2838", "\u283C", "\u2834", "\u2826", "\u2827", "\u2807", "\u280F"];
  function useRunTicker(active) {
    return useSharedTick(active);
  }
  function runStatus(startedAt, spinChar) {
    const s0 = Number(startedAt) || 0;
    if (!s0) return "\u8FD0\u884C\u4E2D\u2026";
    const sec = Math.max(1, Math.round((Date.now() - s0) / 1e3));
    return spinChar + " \u6B63\u5728\u8DD1 \xB7 " + sec + "s";
  }
  function ToolCard({ it }) {
    const [open, onToggle] = useOpen(it.key, false);
    const name = (0, import_react15.useMemo)(() => niceTool(it.name, it.args) || "\u5DE5\u5177", [it.name, it.args]);
    const peek = (0, import_react15.useMemo)(() => {
      const t = toolTarget(it.name, it.args);
      if (!t) return "";
      return t === name || name.includes(t) ? "" : t;
    }, [it.name, it.args, name]);
    const body = (0, import_react15.useMemo)(() => {
      const args = formatArgs(it.args);
      let s = args ? "\u53C2\u6570\uFF1A" + tidyToolText(args) : "\uFF08\u65E0\u53C2\u6570\uFF09";
      if (it.output) s += "\n--- output ---\n" + tidyToolText(it.output);
      return s;
    }, [it.args, it.output]);
    const running = String(it.status || "run") === "run";
    const tick = useRunTicker(running && (Number(it.startedAt) || 0) > 0);
    const status = running ? runStatus(it.startedAt, SPIN[tick % SPIN.length]) : statusText(it.status, it.ms);
    const cls = running ? statusClass("run") + " live" : statusClass(it.status);
    return /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("details", { className: "tool", open, onToggle, "data-tool-id": it.id || void 0, children: [
      /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("summary", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("span", { className: "name", children: name }),
        running ? null : peek ? /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(GrayPeek, { className: "toolpeek", text: peek }) : null,
        /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("span", { className: cls, children: status })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("pre", { onClick: closeSelfOnContentClick, children: body })
    ] });
  }
  function ToolGroup({ items }) {
    const list = Array.isArray(items) ? items : [];
    const tools = list.filter((t) => t && t.kind === "tool");
    const thinks = list.filter((t) => t && t.kind === "think");
    const _hubKey = "hub-" + (list[0] ? list[0].key : "x");
    const _hubLive = list.some((it) => it && it.isLive);
    const _liveSig = _hubLive ? list.map((it) => String(it && it.key || "")).join("|") : "";
    const _sigRef = (0, import_react15.useRef)("");
    (0, import_react15.useEffect)(() => {
      if (!_hubLive) {
        _sigRef.current = "";
        return;
      }
      if (_sigRef.current && _sigRef.current !== _liveSig) {
        try {
          openMap.delete(_hubKey);
        } catch {
        }
      }
      _sigRef.current = _liveSig;
    }, [_hubLive, _liveSig, _hubKey]);
    const [open, onToggle] = useOpen(_hubKey, false);
    const _running0 = tools.find((t) => t.status === "run" && (Number(t.startedAt) || 0) > 0) || null;
    const tick = useRunTicker(Boolean(_running0));
    const stat = (0, import_react15.useMemo)(() => {
      const n = tools.length;
      const runList = tools.filter((t) => t.status === "run");
      const running = runList.length ? runList[runList.length - 1] : null;
      let name = "\u8C03\u4E86 " + n + " \u6B21\u5DE5\u5177";
      if (thinks.length) name += " \xB7 " + thinks.length + " \u6BB5\u601D\u8003";
      if (running) {
        name = runList.length > 1 ? "\u6B63\u5728\u8DD1 " + runList.length + " \u4E2A\u5DE5\u5177\u2026" : "\u6B63\u5728" + (niceTool(running.name, running.args) || "\u5E72\u6D3B") + "\u2026";
      }
      const statusCls = "status " + (running ? "run live" : "ok");
      const statusTxt = running ? "\u8FD0\u884C\u4E2D" : "";
      const subTxt = hubSubTxt(tools);
      return { name, statusCls, statusTxt, running, thinkCount: thinks.length, subTxt };
    }, [list]);
    const _startedAt = stat.running ? Number(stat.running.startedAt) || 0 : 0;
    const spinOn = !!stat.running && _startedAt > 0;
    const doorTitle = spinOn ? stat.name.replace(/…$/, "") : stat.name;
    const doorSecs = spinOn ? Math.max(1, Math.round((Date.now() - _startedAt) / 1e3)) : 0;
    const bodyRef = (0, import_react15.useRef)(null);
    const followRef = (0, import_react15.useRef)(true);
    const onBodyScroll = () => {
      const el = bodyRef.current;
      if (!el) return;
      followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 8;
    };
    const _lastOfList = list.length ? list[list.length - 1] : null;
    const tailSig = _lastOfList ? String(_lastOfList.output || "").length + String(_lastOfList.text || "").length : 0;
    (0, import_react15.useLayoutEffect)(() => {
      const el = bodyRef.current;
      if (!el || !open) return;
      if (!followRef.current) return;
      el.scrollTop = el.scrollHeight;
    }, [open, list.length, tailSig]);
    if (!tools.length) {
      return /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(import_jsx_runtime13.Fragment, { children: thinks.map((t) => /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(ThinkBlock, { it: t }, t.key)) });
    }
    if (tools.length === 1 && !thinks.length) return /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(ToolCard, { it: tools[0] });
    const last = tools[tools.length - 1];
    const onHubToggle = (e) => {
      onToggle(e);
      const closing = !(e && e.currentTarget && e.currentTarget.open);
      if (closing) {
        try {
          closeOpenKeys(list.map((t) => t.key));
        } catch (err) {
        }
      }
    };
    return /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("details", { className: "toolhub", open, onToggle: onHubToggle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("summary", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("span", { className: "hubname", children: doorTitle }),
        /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(GrayPeek, { text: stat.running ? "" : niceTool(last.name, last.args) }),
        spinOn ? /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("span", { className: "hubStatus", children: [
          SPIN[tick % SPIN.length],
          " \u6B63\u5728\u8DD1 \xB7 ",
          doorSecs,
          "s"
        ] }) : stat.statusTxt ? /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("span", { className: stat.statusCls, children: stat.statusTxt }) : stat.subTxt ? /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("span", { className: "hubSub", children: stat.subTxt }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("div", { className: "hubBody", ref: bodyRef, onScroll: onBodyScroll, onClick: closeSelfOnContentClick, children: list.map((t) => t.kind === "think" ? /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(ThinkBlock, { it: t }, t.key) : /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(ToolCard, { it: t }, t.key)) })
    ] });
  }

  // src-ui/RowBoundary.jsx
  var import_react16 = __toESM(require_react());
  var import_jsx_runtime14 = __toESM(require_jsx_runtime());
  var RowBoundary = class extends import_react16.default.Component {
    constructor(props) {
      super(props);
      this.state = { err: null };
    }
    static getDerivedStateFromError(err) {
      return { err };
    }
    componentDidCatch(err, info) {
      try {
        console.error("[log] \u8FD9\u4E00\u6761\u6E32\u67D3\u51FA\u9519\uFF0C\u5176\u4F59\u7167\u5E38\u663E\u793A\uFF1A", err, info && info.componentStack);
      } catch (e) {
      }
    }
    render() {
      if (this.state.err) {
        const msg = String(this.state.err && this.state.err.message || this.state.err || "\u672A\u77E5\u9519\u8BEF");
        return /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("div", { className: "sysnote", children: /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("span", { children: "\u26A0 \u8FD9\u4E00\u6761\u6E32\u67D3\u51FA\u9519\u4E86\uFF1A" + msg }) });
      }
      return this.props.children;
    }
  };

  // src-ui/LogView.jsx
  var import_jsx_runtime15 = __toESM(require_jsx_runtime());
  function turnTagOf(it) {
    const k = String(it && it.key || "");
    const m = /^(t-\d+)(?:-|$)/.exec(k);
    if (m) return m[1];
    if (/^l-\d+$/.test(k)) return "live";
    return "";
  }
  function hoistTurnThinks(rows) {
    const drop = /* @__PURE__ */ new Set();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.type !== "group" || drop.has(r)) continue;
      const tag = r.tag || "";
      if (!/^t-\d+$/.test(tag)) continue;
      if (r.items.some((x) => x && x.kind === "tool")) continue;
      let merged = false;
      for (let j = i + 1; j < rows.length; j++) {
        const n = rows[j];
        if (!n || drop.has(n)) continue;
        if (n.type === "day") break;
        const nTag = n.type === "group" ? n.tag || "" : turnTagOf(n.it);
        if (nTag !== tag) break;
        if (n.type !== "group" || !n.items.some((x) => x && x.kind === "tool")) continue;
        n.items = r.items.concat(n.items);
        drop.add(r);
        merged = true;
        break;
      }
      if (merged) continue;
      for (let j = i - 1; j >= 0; j--) {
        const n = rows[j];
        if (!n || drop.has(n)) continue;
        if (n.type === "day") break;
        if (n.type === "item") {
          const k = n.it && n.it.kind;
          if (k === "user" || k === "mate" || k === "say") break;
          continue;
        }
        if (n.type !== "group") continue;
        if (!n.items.some((x) => x && x.kind === "tool")) continue;
        n.items = n.items.concat(r.items);
        drop.add(r);
        break;
      }
    }
    return drop.size ? rows.filter((r) => !drop.has(r)) : rows;
  }
  var HUB_MAX_ITEMS = 100;
  function dayKeyOf(ts) {
    const n = Number(ts) || 0;
    if (!n) return "";
    const d = new Date(n);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  function dayLabelOf(ts) {
    const d = new Date(Number(ts));
    if (isNaN(d.getTime())) return "";
    const p = (n) => String(n).padStart(2, "0");
    const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    const now = /* @__PURE__ */ new Date();
    const yest = new Date(now.getTime() - 864e5);
    const ymd = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
    if (sameDay(d, now)) return "\u4ECA\u5929 \xB7 " + ymd;
    if (sameDay(d, yest)) return "\u6628\u5929 \xB7 " + ymd;
    return ymd;
  }
  function toRows(items) {
    const rows = [];
    let run = null;
    let lastAsk = null;
    let lastDay = "";
    let lastModel = "";
    for (const it of items) {
      if (it.kind === "tool" || it.kind === "think") {
        const tag = turnTagOf(it);
        if (run && run.items.length >= HUB_MAX_ITEMS) run = null;
        if (run) run.items.push(it);
        else {
          run = { type: "group", key: "hub-" + it.key, tag, items: [it] };
          rows.push(run);
        }
        continue;
      }
      run = null;
      if ((it.kind === "user" || it.kind === "mate") && !it.isLive) {
        lastAsk = { at: it.rewindId, text: it.text };
      }
      let modelBadge = "";
      if (it.kind === "assistant") {
        const m = String(it.model || "").trim();
        if (m && m !== lastModel) modelBadge = m;
        lastModel = m || lastModel;
      }
      const dk = dayKeyOf(it.ts);
      if (dk && dk !== lastDay) {
        lastDay = dk;
        rows.push({ type: "day", key: "day-" + dk + "-" + it.key, label: dayLabelOf(it.ts) });
      }
      rows.push({ type: "item", key: it.key, it, ask: lastAsk, modelBadge });
    }
    return hoistTurnThinks(rows);
  }
  function groupImageRows(rows) {
    const isImg = (r) => r && r.type === "item" && r.it && r.it.kind === "file" && r.it.fkind === "image";
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!isImg(r)) {
        out.push(r);
        continue;
      }
      const imgs = [r];
      let j = i + 1;
      while (j < rows.length && isImg(rows[j])) {
        imgs.push(rows[j]);
        j++;
      }
      if (imgs.length > 1) out.push({ type: "imgs", key: "imgs-" + r.key, items: imgs.map((x) => x.it) });
      else out.push(r);
      i = j - 1;
    }
    return out;
  }
  function LogView() {
    (0, import_react17.useSyncExternalStore)(subscribe, getVersion, getVersion);
    const snap = getSnapshot();
    const merged = (0, import_react17.useMemo)(() => buildMerged(snap), [snap.sid, snap.turns, snap.live, snap.pendingUser, snap.notes, snap.windowStart, snap.archTurns, snap.compressing]);
    const rows = (0, import_react17.useMemo)(() => groupImageRows(toRows(merged.items)), [merged]);
    const __renderT0 = (0, import_react17.useRef)(0);
    if (typeof performance !== "undefined" && performance.now) __renderT0.current = performance.now();
    (0, import_react17.useLayoutEffect)(() => {
      try {
        const w = window;
        const cur = w.__xyFrameCost || (w.__xyFrameCost = {
          last: 0,
          avg: 0,
          max: 0,
          n: 0,
          rows: 0,
          hist: [],
          reset: function() {
            this.last = 0;
            this.avg = 0;
            this.max = 0;
            this.n = 0;
            this.hist = [];
          }
        });
        const dt = performance.now() - __renderT0.current;
        if (Number.isFinite(dt) && dt >= 0) {
          const v = Math.round(dt * 100) / 100;
          cur.last = v;
          if (v > cur.max) cur.max = v;
          cur.sum = (cur.sum || 0) + v;
          cur.n += 1;
          cur.avg = Math.round(cur.sum / cur.n * 100) / 100;
          cur.rows = rows.length;
          if (cur.hist.length >= 240) cur.hist.shift();
          cur.hist.push(v);
        }
      } catch (e) {
      }
    }, [rows]);
    const listRef = (0, import_react17.useRef)(null);
    const atBottomRef = (0, import_react17.useRef)(true);
    const userScrolledRef = (0, import_react17.useRef)(false);
    const lastHeightRef = (0, import_react17.useRef)(0);
    const lastDistRef = (0, import_react17.useRef)(0);
    const lastScrollTopRef = (0, import_react17.useRef)(0);
    const keepFromBottom = (0, import_react17.useRef)(null);
    const preSwapScrollTop = (0, import_react17.useRef)(0);
    const selfWriteRef = (0, import_react17.useRef)(0);
    const prevCountRef = (0, import_react17.useRef)(0);
    const followRef = (0, import_react17.useRef)(true);
    const writeTop = (v) => {
      const el = listRef.current || document.getElementById("log");
      if (!el) return;
      const want = Number(v);
      if (!Number.isFinite(want)) return;
      selfWriteRef.current = want;
      try {
        el.scrollTop = want;
      } catch (e) {
      }
    };
    if (!listRef.current) listRef.current = document.getElementById("log");
    if (userScrolledRef.current && listRef.current) {
      const t = listRef.current.scrollTop;
      if (typeof t === "number" && t >= 0) preSwapScrollTop.current = t;
    }
    (0, import_react17.useLayoutEffect)(() => {
      const el = listRef.current || document.getElementById("log");
      if (!el) return;
      listRef.current = el;
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 8;
      const dist = () => el.scrollHeight - el.scrollTop - el.clientHeight;
      lastHeightRef.current = el.scrollHeight;
      const onScroll = () => {
        const h = el.scrollHeight;
        const d = dist();
        const st0 = el.scrollTop;
        if (selfWriteRef.current > 0 && Math.abs(st0 - selfWriteRef.current) <= 1) {
          selfWriteRef.current = 0;
          lastHeightRef.current = h;
          lastDistRef.current = d;
          lastScrollTopRef.current = st0;
          atBottomRef.current = d <= 8;
          try {
            window.paintToBottom && window.paintToBottom();
          } catch (e) {
          }
          return;
        }
        const shrank = h < lastHeightRef.current;
        lastHeightRef.current = h;
        if (shrank) {
          lastScrollTopRef.current = st0;
          lastDistRef.current = d;
        }
        if (!shrank) {
          const st = el.scrollTop;
          const wentUp = st < lastScrollTopRef.current - 0.5;
          atBottomRef.current = wentUp ? false : d <= 8;
          if (wentUp) userScrolledRef.current = true;
          const prevDist = lastDistRef.current;
          lastDistRef.current = d;
          if (!wentUp && d <= 8) followRef.current = true;
          if (!wentUp && d <= 8 && prevDist <= 8) userScrolledRef.current = false;
          lastScrollTopRef.current = st;
        }
        try {
          window.paintToBottom && window.paintToBottom();
        } catch (e) {
        }
      };
      const onUserIntent = () => {
        userScrolledRef.current = true;
        selfWriteRef.current = 0;
      };
      const onTouchMove = () => {
        userScrolledRef.current = true;
        selfWriteRef.current = 0;
        followRef.current = false;
      };
      const fromInnerScroller = (e) => {
        try {
          const t = e && e.target;
          if (!t || t === el || !el.contains(t)) return false;
          const box = t.closest && t.closest(".hubBody, .thinkBody, details.tool > pre");
          if (!box) return false;
          const hostDetails = box.closest && box.closest("details");
          if (hostDetails && !hostDetails.open) return false;
          if (box.scrollHeight <= box.clientHeight + 1) return false;
          if (box.classList.contains("hubBody")) {
            const dir = Number(e && e.deltaY) || 0;
            if (dir === 0) return true;
            const atTop = box.scrollTop <= 1;
            const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
            if (dir < 0 && atTop) return false;
            if (dir > 0 && atBottom) return false;
            return true;
          }
          return true;
        } catch (err) {
          return false;
        }
      };
      const onWheel = (e) => {
        if (fromInnerScroller(e)) return;
        selfWriteRef.current = 0;
        userScrolledRef.current = true;
        if (e && Number(e.deltaY) < 0) {
          atBottomRef.current = false;
          followRef.current = false;
        }
      };
      const onKey = (e) => {
        if (fromInnerScroller(e)) return;
        selfWriteRef.current = 0;
        userScrolledRef.current = true;
        const k = e && e.key;
        if (k === "ArrowUp" || k === "PageUp" || k === "Home") {
          atBottomRef.current = false;
          followRef.current = false;
        }
      };
      el.addEventListener("scroll", onScroll, { passive: true });
      el.addEventListener("wheel", onWheel, { passive: true });
      el.addEventListener("touchmove", onTouchMove, { passive: true });
      el.addEventListener("pointerdown", onUserIntent, { passive: true });
      el.addEventListener("keydown", onKey);
      let pending = false;
      const pin = () => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          if (!followRef.current) return;
          try {
            writeTop(el.scrollHeight);
          } catch (e) {
          }
        });
      };
      let mo = null;
      try {
        mo = new MutationObserver(pin);
        mo.observe(el, { childList: true, subtree: true, characterData: true });
      } catch (e) {
      }
      let ro = null;
      try {
        ro = new ResizeObserver(pin);
        ro.observe(el);
      } catch (e) {
      }
      return () => {
        el.removeEventListener("scroll", onScroll);
        el.removeEventListener("wheel", onWheel);
        el.removeEventListener("touchmove", onTouchMove);
        el.removeEventListener("pointerdown", onUserIntent);
        el.removeEventListener("keydown", onKey);
        try {
          if (mo) mo.disconnect();
        } catch (e) {
        }
        try {
          if (ro) ro.disconnect();
        } catch (e) {
        }
      };
    }, []);
    (0, import_react17.useLayoutEffect)(() => {
      const el = listRef.current;
      if (!el) return;
      try {
        el.classList.toggle("long-list", merged.totalTurns > 150);
      } catch (e) {
      }
    }, [merged.totalTurns]);
    const sidRef = (0, import_react17.useRef)(null);
    (0, import_react17.useLayoutEffect)(() => {
      const el = listRef.current || document.getElementById("log");
      if (!el) return;
      listRef.current = el;
      const prev = sidRef.current;
      sidRef.current = snap.sid;
      if (prev === null || prev === snap.sid) return;
      archPending.current = false;
      archKeepFromBottom.current = null;
      archSegRef.current = "";
      atBottomRef.current = true;
      followRef.current = true;
      userScrolledRef.current = false;
      lastDistRef.current = 0;
      preSwapScrollTop.current = 0;
      keepFromBottom.current = null;
      try {
        writeTop(el.scrollHeight);
      } catch (e) {
      }
      lastHeightRef.current = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    }, [snap.sid]);
    const count = merged.items.length;
    (0, import_react17.useLayoutEffect)(() => {
      const el = listRef.current;
      if (!el) return;
      if (keepFromBottom.current != null) return;
      if (followRef.current) {
        writeTop(el.scrollHeight);
        return;
      }
      try {
        const want = preSwapScrollTop.current;
        if (want > 0 && Math.abs(el.scrollTop - want) > 4) writeTop(want);
      } catch (e) {
      }
      if (count > prevCountRef.current) {
        try {
          if (window.noteNewContent) window.noteNewContent();
        } catch (e) {
        }
      }
      prevCountRef.current = count;
    }, [count]);
    const OLDER_STEP = 100;
    const OLDER_TRIGGER = 240;
    const startRef = (0, import_react17.useRef)(0);
    startRef.current = merged.start;
    const olderPending = (0, import_react17.useRef)(false);
    const archSegRef = (0, import_react17.useRef)("");
    archSegRef.current = merged.archSeg || "";
    const archPending = (0, import_react17.useRef)(false);
    const archFlight = (0, import_react17.useRef)(0);
    const archKeepFromBottom = (0, import_react17.useRef)(null);
    (0, import_react17.useLayoutEffect)(() => {
      const el = listRef.current || document.getElementById("log");
      if (!el) return;
      const tryLoad = () => {
        if (startRef.current <= 0) {
          if (archPending.current) return;
          const _seg = archSegRef.current;
          if (!_seg) return;
          let _done = [];
          try {
            _done = unlockedSegs(snap.sid);
          } catch (e) {
          }
          if (_done.includes(_seg)) return;
          archPending.current = true;
          const _flight = ++archFlight.current;
          archKeepFromBottom.current = el.scrollHeight - el.scrollTop;
          setTimeout(() => {
            if (archFlight.current === _flight) archPending.current = false;
          }, 4e3);
          unlockSegment(snap.sid, _seg).then((r) => {
            archPending.current = false;
            if (!r || !r.ok) {
              archKeepFromBottom.current = null;
              return;
            }
          }).catch(() => {
            archPending.current = false;
            archKeepFromBottom.current = null;
          });
          return;
        }
        if (olderPending.current) return;
        olderPending.current = true;
        keepFromBottom.current = el.scrollHeight - el.scrollTop;
        setTimeout(() => {
          olderPending.current = false;
        }, 1500);
        setWindowStart(snap.sid, Math.max(0, startRef.current - OLDER_STEP));
      };
      const onScrollNearTop = () => {
        if (el.scrollTop > OLDER_TRIGGER) return;
        tryLoad();
      };
      el.addEventListener("scroll", onScrollNearTop, { passive: true });
      if (el.scrollTop <= 0 && el.scrollHeight <= el.clientHeight + 8) tryLoad();
      return () => el.removeEventListener("scroll", onScrollNearTop);
    }, [snap.sid, merged.start]);
    (0, import_react17.useLayoutEffect)(() => {
      olderPending.current = false;
      const el = listRef.current;
      if (!el || keepFromBottom.current == null) return;
      writeTop(el.scrollHeight - keepFromBottom.current);
      keepFromBottom.current = null;
    }, [merged.start]);
    (0, import_react17.useLayoutEffect)(() => {
      archPending.current = false;
      const el = listRef.current;
      if (!el || archKeepFromBottom.current == null) return;
      writeTop(el.scrollHeight - archKeepFromBottom.current);
      archKeepFromBottom.current = null;
    }, [snap.archTurns]);
    const lastItem = merged.items.length ? merged.items[merged.items.length - 1] : null;
    return /* @__PURE__ */ (0, import_jsx_runtime15.jsxs)(import_jsx_runtime15.Fragment, { children: [
      rows.map((r) => (
        /**
         * 【2026-11-12 加·行 key 带上会话身份】
         *
         * item key 只有轮次绝对下标（`t-81-tl0` / `hub-t-81-tl0`），两个会话的
         * 同号轮次完全一样。React 按 key 复用组件实例，于是切会话时**这一行不会重建**：
         * 它的 `useState`（useOpen 的展开态、WorkerCard 的展开…）原样留着，
         * `useOpen` 的初值也不会重新从 openMap 读 —— 主人看到的就是
         * 「B 里第 81 轮的柜子自己开着」（探针三 复现）。
         *
         * 加上 sid 前缀之后，换屏时每一行都是新实例：展开态从 openMap 重新读
         * （那边已经按会话分账），别的一并归零。sid 不换时 key 不变，不影响重渲染复用。
         */
        /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(RowBoundary, { children: renderRow(r, merged.running, lastItem, snap.sid) }, snap.sid + "\0" + r.key)
      )),
      /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(TeamBar, { sid: snap.sid, items: merged.items })
    ] });
  }
  function renderRow(r, running, lastItem, sid) {
    {
      if (r.type === "day") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("div", { className: "daySep", role: "separator", children: r.label });
      if (r.type === "imgs") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("div", { className: "imgFlow", children: r.items.map((it2) => /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(FileCard_default, { it: it2 }, it2.key)) });
      if (r.type === "group") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(ToolGroup, { items: r.items });
      const it = r.it;
      if (it.kind === "user") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(UserBubble, { it });
      if (it.kind === "say" || it.kind === "mate") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(MateBubble, { it, ask: r.ask });
      if (it.kind === "assistant") {
        const streaming = Boolean(running && it.isLive && lastItem && lastItem.key === it.key);
        return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(AssistantBubble, { it, ask: r.ask, streaming, modelBadge: r.modelBadge });
      }
      if (it.kind === "think") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(ThinkBlock, { it });
      if (it.kind === "worker") {
        if (it.status === "run") return null;
        return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(
          WorkerCard,
          {
            it,
            onStop: sid && it.status === "run" ? (wid) => {
              teamStopWorker(sid, wid);
            } : void 0
          }
        );
      }
      if (it.kind === "note") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(SysNote, { it, sid });
      if (it.kind === "csum") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(CsumBar, { it, sid });
      if (it.kind === "file") return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(FileCard_default, { it });
      return null;
    }
  }

  // src-ui/main.jsx
  var import_jsx_runtime16 = __toESM(require_jsx_runtime());
  function mount() {
    const el = document.getElementById("log");
    if (!el) return false;
    if (window.__logRoot) return true;
    try {
      el.replaceChildren();
    } catch (e) {
      el.textContent = "";
    }
    const root = (0, import_client.createRoot)(el);
    window.__logRoot = root;
    (0, import_react_dom2.flushSync)(() => root.render(/* @__PURE__ */ (0, import_jsx_runtime16.jsx)(LogView, {})));
    try {
      console.info("[log] React \u5DF2\u63A5\u7BA1 #log");
    } catch (e) {
    }
    return true;
  }
  if (!mount()) {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  }
  try {
    primeMateColors();
  } catch (e) {
  }
  window.__mateColorsApply = applyMateColor;
  window.__logDebug = { React: import_react18.default, createRoot: import_client.createRoot, LogView, store: store_exports };
})();
