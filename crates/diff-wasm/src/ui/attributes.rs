//! Bind DOM attributes without ever interpreting repository text as markup.
use super::Bridge;
use js_sys::{Object, Reflect};
use leptos::tachys::renderer::Rndr;
use wasm_bindgen::prelude::*;
use web_sys::Element;

fn read(v: &JsValue, k: &JsValue) -> JsValue {
    Reflect::get(v, k).unwrap_throw()
}
fn string(v: &JsValue) -> String {
    if let Some(s) = v.as_string() {
        s
    } else if let Some(n) = v.as_f64() {
        n.to_string()
    } else if let Some(b) = v.as_bool() {
        b.to_string()
    } else {
        String::new()
    }
}
fn name(key: &str) -> &str {
    match key {
        "className" => "class",
        "htmlFor" => "for",
        "tabIndex" => "tabindex",
        "strokeWidth" => "stroke-width",
        "strokeLinecap" => "stroke-linecap",
        "strokeLinejoin" => "stroke-linejoin",
        "strokeDasharray" => "stroke-dasharray",
        "stopColor" => "stop-color",
        "stopOpacity" => "stop-opacity",
        "clipPath" => "clip-path",
        "fillRule" => "fill-rule",
        _ => key,
    }
}
fn property(el: &Element, key: &str, v: &JsValue) {
    let absent = v.is_undefined() || v.is_null();
    if matches!(key, "value" | "checked" | "defaultValue")
        && matches!(el.tag_name().as_str(), "INPUT" | "TEXTAREA" | "SELECT")
    {
        let attr = JsValue::from_str(key);
        let next = if key == "checked" {
            JsValue::from_bool(v.is_truthy())
        } else {
            JsValue::from_str(&string(v))
        };
        if read(el, &attr) != next {
            Reflect::set(el, &attr, &next).unwrap_throw();
        }
        return;
    }
    let is_flag = matches!(
        key,
        "disabled"
            | "checked"
            | "open"
            | "required"
            | "hidden"
            | "inert"
            | "multiple"
            | "readOnly"
            | "autoFocus"
            | "selected"
            | "noValidate"
    );
    let key = name(key);
    if absent || (is_flag && !v.is_truthy()) {
        Rndr::remove_attribute(el, key);
    } else if is_flag {
        Rndr::set_attribute(el, key, "");
    } else {
        Rndr::set_attribute(el, key, &string(v));
    }
}

pub(super) fn apply(bridge: &Bridge, el: &Element, old: Option<&Object>, next: &Object) {
    let mut listeners = false;
    if let Some(old) = old {
        for key in Object::keys(old) {
            if Reflect::has(next, &key).unwrap_throw() {
                continue;
            }
            let k = key.as_string().unwrap_throw();
            if k.starts_with("on") || k == "style" {
                listeners = true
            } else if k != "ref" {
                property(el, &k, &JsValue::UNDEFINED)
            }
        }
    }
    for key in Object::keys(next) {
        let v = read(next, &key);
        let k = key.as_string().unwrap_throw();
        if k == "ref" {
            continue;
        }
        if k == "autoFocus" && old.is_none() && v.is_truthy() {
            bridge.focus(el)
        }
        if k.starts_with("on") || k == "style" {
            listeners = true;
            continue;
        }
        if !matches!(k.as_str(), "value" | "checked") && old.is_some_and(|o| read(o, &key) == v) {
            continue;
        }
        if k == "defaultValue" && old.is_some() {
            continue;
        }
        property(el, &k, &v);
    }
    if listeners {
        bridge.bind_events(
            el,
            old.map(|o| o.as_ref()).unwrap_or(&JsValue::UNDEFINED),
            next,
        );
    }
    let key = JsValue::from_str("ref");
    let prev = old.map(|o| read(o, &key)).unwrap_or(JsValue::UNDEFINED);
    let new = read(next, &key);
    if prev != new {
        bridge.attach(el, &prev, &new)
    }
}

pub(super) fn release(bridge: &Bridge, el: &Element, props: &Object) {
    let prev = read(props, &JsValue::from_str("ref"));
    if prev.is_truthy() {
        bridge.attach(el, &prev, &JsValue::UNDEFINED)
    }
    bridge.bind_events(el, props, &JsValue::UNDEFINED);
}
