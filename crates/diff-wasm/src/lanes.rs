//! Git Log SVG geometry rendered by Leptos without layout wrappers.
#[derive(Clone, Copy)]
struct Geometry {
    height: f64,
    inset: f64,
    lane_width: f64,
}

impl Geometry {
    fn x(self, lane: f64) -> f64 {
        self.inset + lane * self.lane_width
    }
    fn width(self, lanes: f64) -> f64 {
        self.inset * 2.0 + (lanes - 1.0).max(0.0) * self.lane_width
    }
    fn edge(self, from: f64, to: f64) -> String {
        let x = self.x(from);
        let end = self.x(to);
        let middle = self.height / 2.0;
        let control = middle * 1.5;
        if from == to {
            format!("M {x} {middle} V {}", self.height)
        } else {
            format!(
                "M {x} {middle} C {x} {control} {end} {control} {end} {}",
                self.height
            )
        }
    }
    fn stem(self, lane: f64) -> String {
        let x = self.x(lane);
        format!("M {x} 0 L {x} {}", self.height / 2.0)
    }
}

#[cfg(target_arch = "wasm32")]
mod view {
    use super::Geometry;
    use js_sys::{Array, Function, Object, Reflect};
    use leptos::prelude::*;
    use wasm_bindgen::{JsCast, JsValue};
    use web_sys::Element;

    const COLORS: [&str; 6] = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
    fn get(props: &JsValue, field: &str) -> JsValue {
        Reflect::get(props, &JsValue::from_str(field)).unwrap_or(JsValue::UNDEFINED)
    }
    fn number(props: &JsValue, field: &str) -> f64 {
        get(props, field).as_f64().unwrap_or_default()
    }
    fn geometry(props: &Object) -> Geometry {
        Geometry {
            height: number(props, "rowHeight"),
            inset: number(props, "inset"),
            lane_width: number(props, "laneWidth"),
        }
    }
    fn color(props: &Object, lane: f64) -> String {
        if let Some(callback) = get(props, "color").dyn_ref::<Function>() {
            return callback
                .call1(&JsValue::UNDEFINED, &JsValue::from_f64(lane))
                .unwrap_or_else(|error| wasm_bindgen::throw_val(error))
                .as_string()
                .unwrap_or_default();
        }
        format!("var({})", COLORS[lane as usize % COLORS.len()])
    }

    pub(crate) fn lanes(props: &Object) -> Element {
        let geometry = geometry(props);
        let row = get(props, "row");
        let lane = number(&row, "lane");
        let introduced = get(&row, "introduced").as_bool().unwrap_or(false);
        let edges = Array::from(&get(&row, "edges")).iter().map(|edge| {
            let from = number(&edge, "from");
            let to = number(&edge, "to");
            let boundary = get(&edge, "boundary").as_bool().unwrap_or(false);
            let path = geometry.edge(from, to);
            let stroke = color(props, from);
            view! { <path d=path stroke=stroke stroke-dasharray=boundary.then_some("2 3") fill="none" /> }
        }).collect_view();
        let before = Array::from(&get(&row, "before"));
        let stems = (0..before.length()).filter_map(|index| {
            // Undefined is a sparse-array hole, which the original SVG omits.
            if before.get(index).is_undefined() || (introduced && f64::from(index) == lane) { return None; }
            Some(view! { <path d=geometry.stem(f64::from(index)) stroke=color(props, f64::from(index)) /> })
        }).collect_view();
        let middle = geometry.height / 2.0;
        let dot = (!get(props, "interactive").as_bool().unwrap_or(false)).then(|| {
            view! { <circle cx=geometry.x(lane) cy=middle r="4" fill=color(props, lane) /> }
        });
        let natural_width = geometry.width(number(props, "lanes"));
        let width = if get(props, "fixedSpacing").as_bool().unwrap_or(false) {
            natural_width
        } else {
            natural_width.min(420.0)
        };
        let view_box = format!("0 0 {natural_width} {}", geometry.height);
        let state=view! { <svg width=width height=geometry.height viewBox=view_box preserveAspectRatio="none" aria-hidden="true">{edges}{stems}{dot}</svg> }.build();
        (*state).clone()
    }

    pub(crate) fn update_lanes(el: &Element, old: &Object, props: &Object) {
        if [
            "row",
            "lanes",
            "fixedSpacing",
            "color",
            "rowHeight",
            "inset",
            "laneWidth",
            "interactive",
        ]
        .iter()
        .all(|field| Object::is(&get(old, field), &get(props, field)))
        {
            return;
        }
        let next = lanes(props);
        for name in ["width", "height", "viewBox"] {
            if let Some(value) = next.get_attribute(name) {
                el.set_attribute(name, &value).expect("valid SVG attribute");
            }
        }
        // Retain the interactive RepositoryDot and the renderer's child markers.
        let mut child = el.first_element_child();
        while let Some(node) = child {
            child = node.next_element_sibling();
            if node.local_name() == "path"
                || (node.local_name() == "circle" && node.get_attribute("class").is_none())
            {
                node.remove();
            }
        }
        let anchor = el.first_child();
        let mut child = next.first_element_child();
        while let Some(node) = child {
            child = node.next_element_sibling();
            el.insert_before(&node, anchor.as_ref())
                .expect("move Leptos graph geometry");
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(super) use view::{lanes, update_lanes};

#[cfg(test)]
mod tests {
    use super::Geometry;
    #[test]
    fn curve_matches_existing_half_row_spacing_and_tangents() {
        let g = Geometry {
            height: 28.0,
            inset: 10.0,
            lane_width: 14.0,
        };
        assert_eq!(g.edge(0.0, 1.0), "M 10 14 C 10 21 24 21 24 28");
        assert_eq!(g.edge(1.0, 0.0), "M 24 14 C 24 21 10 21 10 28");
        assert_eq!(g.edge(2.0, 2.0), "M 38 14 V 28");
        assert_eq!(g.stem(1.0), "M 24 0 L 24 14");
        assert_eq!(g.width(0.0), 20.0);
        assert_eq!(g.width(1.0), 20.0);
        assert_eq!(g.width(3.0), 48.0);
    }
}
