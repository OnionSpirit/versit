//! Client-side Leptos views. A controller supplies values, callbacks and keyed
//! children. Rust owns each reactive scope and its retained Tachys view state.
//! This also lets a JS editor or a separate diff page own an element's contents.
mod attributes;
mod region;
mod templates {
    include!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../generated/diff/views.rs"
    ));
}

use js_sys::{Function, Object};
use leptos::{
    __reexports::send_wrapper::SendWrapper,
    prelude::*,
    reactive::{
        effect::{ImmediateEffect, batch},
        owner::LocalStorage,
    },
    tachys::{renderer::Rndr, view::Render},
};
use region::{Layout, Region};
use std::{cell::RefCell, rc::Rc};
use wasm_bindgen::prelude::*;
use web_sys::{Element, Node};

#[wasm_bindgen]
extern "C" {
    pub type Bridge;
    #[wasm_bindgen(method)]
    fn controller(this: &Bridge, factory: &JsValue) -> Controller;
    #[wasm_bindgen(method, js_name = bind)]
    fn bind_events(this: &Bridge, el: &Element, old: &JsValue, next: &JsValue);
    #[wasm_bindgen(method)]
    fn focus(this: &Bridge, element: &Element);
    #[wasm_bindgen(method)]
    fn attach(this: &Bridge, element: &Element, old: &JsValue, next: &JsValue);
    type Controller;
    #[wasm_bindgen(method)]
    fn evaluate(this: &Controller, props: &JsValue, context: &JsValue) -> JsValue;
    #[wasm_bindgen(method)]
    fn unchanged(this: &Controller, props: &JsValue, context: &JsValue) -> bool;
    #[wasm_bindgen(method)]
    fn context(this: &Controller) -> JsValue;
    #[wasm_bindgen(method)]
    fn rendered(this: &Controller);
    #[wasm_bindgen(method)]
    fn dispose(this: &Controller);
    pub type Frame;
    #[wasm_bindgen(method, getter)]
    fn tag(this: &Frame) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn props(this: &Frame) -> Object;
    #[wasm_bindgen(method, getter)]
    fn key(this: &Frame) -> JsValue;
    #[wasm_bindgen(method, getter)]
    fn children(this: &Frame) -> JsValue;
}

type Local<T> = RwSignal<T, LocalStorage>;

/// A signal belongs to the controller's owner. Queued updates from a closed
/// window or an obsolete response cannot revive it.
#[wasm_bindgen]
pub struct UiSignal(Local<JsValue>);

#[wasm_bindgen]
impl UiSignal {
    #[wasm_bindgen(constructor)]
    pub fn new(value: JsValue) -> Self {
        Self(RwSignal::new_local(value))
    }
    pub fn read(&self) -> JsValue {
        self.0.try_get().unwrap_or(JsValue::UNDEFINED)
    }
    pub fn write(&self, value: JsValue) {
        if self.0.try_with_untracked(|old| !Object::is(old, &value)) == Some(true) {
            self.0.set(value);
        }
    }
}

#[wasm_bindgen(js_name = batchUi)]
pub fn batch_ui(changes: &Function) {
    batch(|| changes.call0(&JsValue::UNDEFINED).unwrap_throw());
}

struct Component {
    owner: Owner,
    controller: Controller,
    inputs: Local<(JsValue, JsValue)>,
    bridge: Rc<Bridge>,
    end: Node,
    body: RefCell<Option<Region>>,
}

impl Component {
    fn new(bridge: Rc<Bridge>, factory: &JsValue, props: JsValue, context: JsValue) -> Rc<Self> {
        // The retained entry already owns and disposes its scope. Registering
        // every virtual row as a child of the list as well would accumulate
        // a weak reference per row until the entire list is closed.
        let parent = Owner::current();
        if let Some(parent) = &parent {
            parent.clone().unset();
        }
        let owner = Owner::new();
        if let Some(parent) = parent {
            parent.set();
        }
        let inputs = owner.with(|| RwSignal::new_local((props, context)));
        let instance = Rc::new(Self {
            owner,
            controller: bridge.controller(factory),
            inputs,
            bridge,
            end: Rndr::create_placeholder().into(),
            body: RefCell::new(None),
        });
        // The scoped effect holds only a weak reference; unmount can always
        // dispose the controller, including signals captured in JS callbacks.
        let weak = SendWrapper::new(Rc::downgrade(&instance));
        instance.owner.with(|| {
            ImmediateEffect::new_scoped(move || {
                if let Some(component) = weak.upgrade() {
                    component.render();
                }
            })
        });
        instance
    }
    fn render(&self) {
        self.owner.with(|| {
            let (props, context) = self.inputs.get();
            let children = self.controller.evaluate(&props, &context);
            // Children subscribe to their own signals, never to their parent's.
            untrack(|| {
                let layout = Layout::new(self.bridge.clone(), children, self.controller.context());
                let mut body = self.body.borrow_mut();
                if let Some(region) = body.as_mut() {
                    layout.rebuild(region);
                } else {
                    *body = Some(layout.build());
                }
                self.controller.rendered();
            });
        });
    }
    fn update(&self, props: JsValue, context: JsValue) {
        if !self.controller.unchanged(&props, &context) {
            self.inputs.set((props, context));
        }
    }
}
impl Drop for Component {
    fn drop(&mut self) {
        self.controller.dispose();
        self.body.get_mut().take();
        self.owner.cleanup();
    }
}

#[wasm_bindgen]
pub struct DesktopView {
    owner: Owner,
    bridge: Rc<Bridge>,
    region: Region,
}

#[wasm_bindgen]
impl DesktopView {
    #[wasm_bindgen(constructor)]
    pub fn new(parent: Element, bridge: Bridge, children: JsValue) -> Self {
        let owner = Owner::new();
        let bridge = Rc::new(bridge);
        let region = owner.with(|| {
            let mut region = Layout::new(bridge.clone(), children, JsValue::UNDEFINED).build();
            region.mount(&parent, None);
            region
        });
        Self {
            owner,
            bridge,
            region,
        }
    }
    pub fn update(&mut self, children: JsValue) {
        self.owner.with(|| {
            Layout::new(self.bridge.clone(), children, JsValue::UNDEFINED).rebuild(&mut self.region)
        });
    }
}
impl Drop for DesktopView {
    fn drop(&mut self) {
        self.region.unmount();
        self.owner.cleanup();
    }
}
