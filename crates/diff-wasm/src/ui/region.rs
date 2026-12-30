//! Retained, keyed children for dynamic lists and conditionals. No wrapper
//! elements are added: a component ends with one invisible Tachys placeholder.
use super::{Bridge, Component, Frame, attributes};
use js_sys::Array;
use leptos::{
    svg,
    tachys::{
        renderer::Rndr,
        view::{Mountable, Render},
    },
};
use std::{collections::HashMap, rc::Rc};
use wasm_bindgen::prelude::*;
use web_sys::{Element, Node, Text};

pub(super) struct Layout {
    bridge: Rc<Bridge>,
    children: JsValue,
    context: JsValue,
}
impl Layout {
    pub fn new(bridge: Rc<Bridge>, children: JsValue, context: JsValue) -> Self {
        Self {
            bridge,
            children,
            context,
        }
    }
    fn nested(&self, children: JsValue) -> Self {
        Self::new(self.bridge.clone(), children, self.context.clone())
    }
}

#[derive(Hash, PartialEq, Eq, Clone)]
enum Key {
    Slot(usize),
    Name(String),
    Nested(usize, Box<Key>),
}
struct Item {
    key: Key,
    tag: JsValue,
    value: JsValue,
}

fn collect(items: &mut Vec<Item>, children: JsValue) {
    fn slot(items: &mut Vec<Item>, value: JsValue, index: usize) {
        if value.is_null() || value.is_undefined() || value.as_bool().is_some() {
            return;
        }
        if Array::is_array(&value) {
            let start = items.len();
            collect(items, value);
            for item in &mut items[start..] {
                item.key = Key::Nested(
                    index,
                    Box::new(std::mem::replace(&mut item.key, Key::Slot(0))),
                );
            }
            return;
        }
        let (tag, key) = if value.is_object() {
            let frame: &Frame = value.unchecked_ref();
            let key = frame.key();
            let key = key
                .as_string()
                .or_else(|| key.as_f64().map(|n| n.to_string()));
            (frame.tag(), key.map(Key::Name).unwrap_or(Key::Slot(index)))
        } else {
            (JsValue::NULL, Key::Slot(index))
        };
        items.push(Item { key, tag, value });
    }
    if Array::is_array(&children) {
        for (i, child) in children.unchecked_into::<Array>().iter().enumerate() {
            slot(items, child, i);
        }
    } else {
        slot(items, children, 0);
    }
}

pub(super) struct Region {
    parent: Option<Element>,
    marker: Option<Node>,
    entries: Vec<Entry>,
}
struct Entry {
    key: Key,
    tag: JsValue,
    view: Child,
}
enum Child {
    Text(Text, String),
    Element(Box<BoundElement>),
    Component(Rc<Component>),
    Portal(Region),
}

struct BoundElement {
    el: Element,
    bridge: Rc<Bridge>,
    props: js_sys::Object,
    children: Region,
}
impl Drop for BoundElement {
    fn drop(&mut self) {
        attributes::release(&self.bridge, &self.el, &self.props);
    }
}
impl Drop for Entry {
    fn drop(&mut self) {
        if let Child::Portal(region) = &mut self.view {
            region.unmount()
        }
    }
}

fn element(tag: &str) -> Element {
    match tag {
        "svg" => (*svg::svg().build()).clone(),
        "circle" => (*svg::circle().build()).clone(),
        "path" => (*svg::path().build()).clone(),
        "defs" | "clipPath" | "linearGradient" | "rect" | "g" | "stop" => {
            Rndr::create_element(tag, Some("http://www.w3.org/2000/svg"))
        }
        tag if tag.starts_with('@') => crate::icons::icon(&tag[1..]),
        _ => Rndr::create_element(tag, None),
    }
}

fn text(value: JsValue) -> String {
    value
        .as_string()
        .unwrap_or_else(|| value.as_f64().unwrap_throw().to_string())
}

impl Entry {
    fn build(item: Item, layout: &Layout) -> Self {
        let Item { key, tag, value } = item;
        let view = if tag.is_null() {
            let text = text(value);
            Child::Text(Rndr::create_text_node(&text), text)
        } else {
            let frame: Frame = value.unchecked_into();
            if tag.as_f64().is_some() || tag.is_string() {
                let props = frame.props();
                let lanes = tag == "$lanes";
                let el = if lanes {
                    crate::lanes::lanes(&props)
                } else if let Some(id) = tag.as_f64() {
                    super::templates::element(id as u32)
                } else {
                    element(&tag.as_string().unwrap_throw())
                };
                let mut children = layout.nested(frame.children()).build();
                children.mount(&el, None);
                if !lanes {
                    attributes::apply(&layout.bridge, &el, None, &props);
                }
                Child::Element(Box::new(BoundElement {
                    el,
                    props,
                    children,
                    bridge: layout.bridge.clone(),
                }))
            } else if tag.is_function() {
                Child::Component(Component::new(
                    layout.bridge.clone(),
                    &tag,
                    frame.props().into(),
                    layout.context.clone(),
                ))
            } else {
                let mut content = layout.nested(frame.children()).build();
                content.mount(tag.unchecked_ref(), None);
                Child::Portal(content)
            }
        };
        Self { key, tag, view }
    }
    fn rebuild(&mut self, value: JsValue, layout: &Layout) {
        if let Child::Text(node, old) = &mut self.view {
            let new = text(value);
            if *old != new {
                Rndr::set_text(node, &new);
                *old = new;
            }
            return;
        }
        let frame: Frame = value.unchecked_into();
        match &mut self.view {
            Child::Element(binding) => {
                let props = frame.props();
                layout
                    .nested(frame.children())
                    .rebuild(&mut binding.children);
                if self.tag == "$lanes" {
                    crate::lanes::update_lanes(&binding.el, &binding.props, &props)
                } else {
                    attributes::apply(&binding.bridge, &binding.el, Some(&binding.props), &props);
                }
                binding.props = props;
            }
            Child::Component(instance) => {
                instance.update(frame.props().into(), layout.context.clone())
            }
            Child::Portal(region) => layout.nested(frame.children()).rebuild(region),
            Child::Text(..) => unreachable!(),
        }
    }
    fn first(&self) -> Option<Node> {
        match &self.view {
            Child::Element(el) => Some(el.el.clone().into()),
            Child::Text(text, _) => Some(text.clone().into()),
            Child::Component(component) => component
                .body
                .borrow()
                .as_ref()
                .and_then(Region::first)
                .or_else(|| Some(component.end.clone())),
            Child::Portal(_) => None,
        }
    }
    fn last(&self) -> Option<Node> {
        match &self.view {
            Child::Component(component) => Some(component.end.clone()),
            _ => self.first(),
        }
    }
    fn contains(&self, active: &Element) -> bool {
        match &self.view {
            Child::Element(binding) => binding.el.contains(Some(active)),
            Child::Component(instance) => instance
                .body
                .borrow()
                .as_ref()
                .is_some_and(|body| body.entries.iter().any(|entry| entry.contains(active))),
            _ => false,
        }
    }
    fn mount(&mut self, parent: &Element, marker: Option<&Node>) {
        match &mut self.view {
            Child::Component(component) => {
                Rndr::insert_node(parent, &component.end, marker);
                if let Some(region) = component.body.borrow_mut().as_mut() {
                    region.mount(parent, Some(&component.end));
                }
            }
            _ => {
                if let Some(node) = self.first() {
                    Rndr::insert_node(parent, &node, marker)
                }
            }
        }
    }
    fn remove(&mut self) {
        match &mut self.view {
            Child::Component(component) => {
                if let Some(region) = component.body.borrow_mut().as_mut() {
                    region.detach()
                }
                Rndr::remove(&component.end);
            }
            _ => {
                if let Some(node) = self.first() {
                    Rndr::remove(&node)
                }
            }
        }
    }
}

impl Render for Layout {
    type State = Region;
    fn build(self) -> Region {
        let mut items = Vec::new();
        collect(&mut items, self.children.clone());
        Region {
            parent: None,
            marker: None,
            entries: items
                .into_iter()
                .map(|item| Entry::build(item, &self))
                .collect(),
        }
    }
    fn rebuild(self, region: &mut Region) {
        let mut items = Vec::new();
        collect(&mut items, self.children.clone());
        // Stable lists need neither a map nor DOM moves.
        if items.len() == region.entries.len()
            && items
                .iter()
                .zip(&region.entries)
                .all(|(item, entry)| item.key == entry.key && item.tag == entry.tag)
        {
            for (item, entry) in items.into_iter().zip(&mut region.entries) {
                entry.rebuild(item.value, &self)
            }
            return;
        }
        let before = match region.first().or_else(|| region.marker.clone()) {
            Some(start) => start.previous_sibling(),
            None => region.parent.as_ref().and_then(|el| el.last_child()),
        };
        let mut previous: HashMap<_, _> = region
            .entries
            .drain(..)
            .map(|entry| (entry.key.clone(), entry))
            .collect();
        let mut next = Vec::with_capacity(items.len());
        for item in items {
            let mut existing = previous.remove(&item.key);
            if existing.as_ref().is_some_and(|entry| entry.tag != item.tag) {
                existing.take().unwrap().remove();
            }
            let entry = if let Some(mut entry) = existing {
                entry.rebuild(item.value, &self);
                entry
            } else {
                Entry::build(item, &self)
            };
            next.push(entry);
        }
        for entry in previous.values_mut() {
            entry.remove()
        }
        drop(previous);
        if let Some(parent) = &region.parent {
            // insertBefore on a focused subtree causes a blur, even if the
            // node survives. Treat it as a fixed point and move its siblings.
            let fixed = parent
                .owner_document()
                .and_then(|d| d.active_element())
                .filter(|active| active != parent && parent.contains(Some(active)))
                .and_then(|active| next.iter().position(|entry| entry.contains(&active)));
            let (mut cursor, start) = if let Some(index) = fixed {
                let mut marker = next[index].first();
                for entry in next[..index].iter_mut().rev() {
                    let Some(last) = entry.last() else { continue };
                    if last.next_sibling() != marker {
                        entry.mount(parent, marker.as_ref())
                    }
                    marker = entry.first();
                }
                (
                    next[index].last().and_then(|end| end.next_sibling()),
                    index + 1,
                )
            } else {
                (
                    match before {
                        Some(node) => node.next_sibling(),
                        None => parent.first_child(),
                    },
                    0,
                )
            };
            for entry in &mut next[start..] {
                let Some(first) = entry.first() else { continue };
                if cursor.as_ref() != Some(&first) {
                    entry.mount(parent, cursor.as_ref().or(region.marker.as_ref()));
                } else {
                    cursor = entry.last().and_then(|last| last.next_sibling());
                }
            }
        }
        region.entries = next;
    }
}
impl Region {
    fn first(&self) -> Option<Node> {
        self.entries.iter().find_map(Entry::first)
    }
    fn detach(&mut self) {
        for e in &mut self.entries {
            e.remove()
        }
        self.parent = None;
    }
}
impl Mountable for Region {
    fn mount(&mut self, parent: &Element, marker: Option<&Node>) {
        self.parent = Some(parent.clone());
        self.marker = marker.cloned();
        for entry in &mut self.entries {
            entry.mount(parent, marker)
        }
    }
    fn unmount(&mut self) {
        self.detach();
        self.entries.clear();
    }
    fn insert_before_this(&self, child: &mut dyn Mountable) -> bool {
        if let (Some(parent), Some(first)) = (&self.parent, self.first()) {
            child.mount(parent, Some(&first));
            true
        } else {
            false
        }
    }
    fn elements(&self) -> Vec<Element> {
        let mut elements = Vec::new();
        for entry in &self.entries {
            match &entry.view {
                Child::Element(el) => elements.push(el.el.clone()),
                Child::Component(c) => {
                    if let Some(body) = c.body.borrow().as_ref() {
                        elements.extend(body.elements())
                    }
                }
                _ => (),
            }
        }
        elements
    }
}
