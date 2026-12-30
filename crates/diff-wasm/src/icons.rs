//! Lucide 0.544.0 geometry rendered by Leptos.
//! ISC and Feather MIT notices are preserved in ../LUCIDE-LICENSE.
use leptos::prelude::*;

pub(super) fn icon(name: &str) -> web_sys::Element {
    match name {
        "archive" => {
            let state = view! { <svg>{view!{<rect width="20" height="5" x="2" y="3" rx="1" />}}{view!{<path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" />}}{view!{<path d="M10 12h4" />}}</svg> }.build();
            (*state).clone()
        }
        "archive-restore" => {
            let state = view! { <svg>{view!{<rect width="20" height="5" x="2" y="3" rx="1" />}}{view!{<path d="M4 8v11a2 2 0 0 0 2 2h2" />}}{view!{<path d="M20 8v11a2 2 0 0 1-2 2h-2" />}}{view!{<path d="m9 15 3-3 3 3" />}}{view!{<path d="M12 12v9" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-down" => {
            let state = view! { <svg>{view!{<path d="M12 5v14" />}}{view!{<path d="m19 12-7 7-7-7" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-down-left" => {
            let state = view! { <svg>{view!{<path d="M17 7 7 17" />}}{view!{<path d="M17 17H7V7" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-left" => {
            let state = view! { <svg>{view!{<path d="m12 19-7-7 7-7" />}}{view!{<path d="M19 12H5" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-left-right" => {
            let state = view! { <svg>{view!{<path d="M8 3 4 7l4 4" />}}{view!{<path d="M4 7h16" />}}{view!{<path d="m16 21 4-4-4-4" />}}{view!{<path d="M20 17H4" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-left-to-line" => {
            let state = view! { <svg>{view!{<path d="M3 19V5" />}}{view!{<path d="m13 6-6 6 6 6" />}}{view!{<path d="M7 12h14" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-right" => {
            let state = view! { <svg>{view!{<path d="M5 12h14" />}}{view!{<path d="m12 5 7 7-7 7" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-right-left" => {
            let state = view! { <svg>{view!{<path d="m16 3 4 4-4 4" />}}{view!{<path d="M20 7H4" />}}{view!{<path d="m8 21-4-4 4-4" />}}{view!{<path d="M4 17h16" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-up" => {
            let state = view! { <svg>{view!{<path d="m5 12 7-7 7 7" />}}{view!{<path d="M12 19V5" />}}</svg> }.build();
            (*state).clone()
        }
        "arrow-up-right" => {
            let state = view! { <svg>{view!{<path d="M7 7h10v10" />}}{view!{<path d="M7 17 17 7" />}}</svg> }.build();
            (*state).clone()
        }
        "calendar-days" => {
            let state = view! { <svg>{view!{<path d="M8 2v4" />}}{view!{<path d="M16 2v4" />}}{view!{<rect width="18" height="18" x="3" y="4" rx="2" />}}{view!{<path d="M3 10h18" />}}{view!{<path d="M8 14h.01" />}}{view!{<path d="M12 14h.01" />}}{view!{<path d="M16 14h.01" />}}{view!{<path d="M8 18h.01" />}}{view!{<path d="M12 18h.01" />}}{view!{<path d="M16 18h.01" />}}</svg> }.build();
            (*state).clone()
        }
        "check" => {
            let state = view! { <svg>{view!{<path d="M20 6 9 17l-5-5" />}}</svg> }.build();
            (*state).clone()
        }
        "check-check" => {
            let state = view! { <svg>{view!{<path d="M18 6 7 17l-5-5" />}}{view!{<path d="m22 10-7.5 7.5L13 16" />}}</svg> }.build();
            (*state).clone()
        }
        "cherry" => {
            let state = view! { <svg>{view!{<path d="M2 17a5 5 0 0 0 10 0c0-2.76-2.5-5-5-3-2.5-2-5 .24-5 3Z" />}}{view!{<path d="M12 17a5 5 0 0 0 10 0c0-2.76-2.5-5-5-3-2.5-2-5 .24-5 3Z" />}}{view!{<path d="M7 14c3.22-2.91 4.29-8.75 5-12 1.66 2.38 4.94 9 5 12" />}}{view!{<path d="M22 9c-4.29 0-7.14-2.33-10-7 5.71 0 10 4.67 10 7Z" />}}</svg> }.build();
            (*state).clone()
        }
        "chevron-down" => {
            let state = view! { <svg>{view!{<path d="m6 9 6 6 6-6" />}}</svg> }.build();
            (*state).clone()
        }
        "chevron-left" => {
            let state = view! { <svg>{view!{<path d="m15 18-6-6 6-6" />}}</svg> }.build();
            (*state).clone()
        }
        "chevron-right" => {
            let state = view! { <svg>{view!{<path d="m9 18 6-6-6-6" />}}</svg> }.build();
            (*state).clone()
        }
        "circle-alert" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="12" r="10" />}}{view!{<line x1="12" x2="12" y1="8" y2="12" />}}{view!{<line x1="12" x2="12.01" y1="16" y2="16" />}}</svg> }.build();
            (*state).clone()
        }
        "circle-check" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="12" r="10" />}}{view!{<path d="m9 12 2 2 4-4" />}}</svg> }.build();
            (*state).clone()
        }
        "circle-minus" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="12" r="10" />}}{view!{<path d="M8 12h8" />}}</svg> }.build();
            (*state).clone()
        }
        "clock" => {
            let state = view! { <svg>{view!{<path d="M12 6v6l4 2" />}}{view!{<circle cx="12" cy="12" r="10" />}}</svg> }.build();
            (*state).clone()
        }
        "cloud" => {
            let state = view! { <svg>{view!{<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />}}</svg> }.build();
            (*state).clone()
        }
        "columns-2" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M12 3v18" />}}</svg> }.build();
            (*state).clone()
        }
        "columns-3" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M9 3v18" />}}{view!{<path d="M15 3v18" />}}</svg> }.build();
            (*state).clone()
        }
        "copy" => {
            let state = view! { <svg>{view!{<rect width="14" height="14" x="8" y="8" rx="2" ry="2" />}}{view!{<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />}}</svg> }.build();
            (*state).clone()
        }
        "download" => {
            let state = view! { <svg>{view!{<path d="M12 15V3" />}}{view!{<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />}}{view!{<path d="m7 10 5 5 5-5" />}}</svg> }.build();
            (*state).clone()
        }
        "external-link" => {
            let state = view! { <svg>{view!{<path d="M15 3h6v6" />}}{view!{<path d="M10 14 21 3" />}}{view!{<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />}}</svg> }.build();
            (*state).clone()
        }
        "eye" => {
            let state = view! { <svg>{view!{<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />}}{view!{<circle cx="12" cy="12" r="3" />}}</svg> }.build();
            (*state).clone()
        }
        "eye-off" => {
            let state = view! { <svg>{view!{<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />}}{view!{<path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />}}{view!{<path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />}}{view!{<path d="m2 2 20 20" />}}</svg> }.build();
            (*state).clone()
        }
        "file-clock" => {
            let state = view! { <svg>{view!{<path d="M14 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="M16 22h2a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3" />}}{view!{<path d="M8 14v2.2l1.6 1" />}}{view!{<circle cx="8" cy="16" r="6" />}}</svg> }.build();
            (*state).clone()
        }
        "file-code-2" => {
            let state = view! { <svg>{view!{<path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4" />}}{view!{<path d="M14 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="m5 12-3 3 3 3" />}}{view!{<path d="m9 18 3-3-3-3" />}}</svg> }.build();
            (*state).clone()
        }
        "file-diff" => {
            let state = view! { <svg>{view!{<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />}}{view!{<path d="M9 10h6" />}}{view!{<path d="M12 13V7" />}}{view!{<path d="M9 17h6" />}}</svg> }.build();
            (*state).clone()
        }
        "file-pen-line" => {
            let state = view! { <svg>{view!{<path d="m18 5-2.414-2.414A2 2 0 0 0 14.172 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2" />}}{view!{<path d="M21.378 12.626a1 1 0 0 0-3.004-3.004l-4.01 4.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" />}}{view!{<path d="M8 18h1" />}}</svg> }.build();
            (*state).clone()
        }
        "file-plus-2" => {
            let state = view! { <svg>{view!{<path d="M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4" />}}{view!{<path d="M14 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="M3 15h6" />}}{view!{<path d="M6 12v6" />}}</svg> }.build();
            (*state).clone()
        }
        "file-search" => {
            let state = view! { <svg>{view!{<path d="M14 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="M4.268 21a2 2 0 0 0 1.727 1H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v3" />}}{view!{<path d="m9 18-1.5-1.5" />}}{view!{<circle cx="5" cy="14" r="3" />}}</svg> }.build();
            (*state).clone()
        }
        "file-text" => {
            let state = view! { <svg>{view!{<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />}}{view!{<path d="M14 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="M10 9H8" />}}{view!{<path d="M16 13H8" />}}{view!{<path d="M16 17H8" />}}</svg> }.build();
            (*state).clone()
        }
        "files" => {
            let state = view! { <svg>{view!{<path d="M15 2a2 2 0 0 1 1.414.586l4 4A2 2 0 0 1 21 8v7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />}}{view!{<path d="M15 2v4a2 2 0 0 0 2 2h4" />}}{view!{<path d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1" />}}</svg> }.build();
            (*state).clone()
        }
        "folder" => {
            let state = view! { <svg>{view!{<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />}}</svg> }.build();
            (*state).clone()
        }
        "folder-git-2" => {
            let state = view! { <svg>{view!{<path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5" />}}{view!{<circle cx="13" cy="12" r="2" />}}{view!{<path d="M18 19c-2.8 0-5-2.2-5-5v8" />}}{view!{<circle cx="20" cy="19" r="2" />}}</svg> }.build();
            (*state).clone()
        }
        "folder-open" => {
            let state = view! { <svg>{view!{<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />}}</svg> }.build();
            (*state).clone()
        }
        "folders" => {
            let state = view! { <svg>{view!{<path d="M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6z" />}}{view!{<path d="M3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1" />}}</svg> }.build();
            (*state).clone()
        }
        "git-branch" => {
            let state = view! { <svg>{view!{<line x1="6" x2="6" y1="3" y2="15" />}}{view!{<circle cx="18" cy="6" r="3" />}}{view!{<circle cx="6" cy="18" r="3" />}}{view!{<path d="M18 9a9 9 0 0 1-9 9" />}}</svg> }.build();
            (*state).clone()
        }
        "git-branch-plus" => {
            let state = view! { <svg>{view!{<path d="M6 3v12" />}}{view!{<path d="M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />}}{view!{<path d="M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" />}}{view!{<path d="M15 6a9 9 0 0 0-9 9" />}}{view!{<path d="M18 15v6" />}}{view!{<path d="M21 18h-6" />}}</svg> }.build();
            (*state).clone()
        }
        "git-commit-horizontal" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="12" r="3" />}}{view!{<line x1="3" x2="9" y1="12" y2="12" />}}{view!{<line x1="15" x2="21" y1="12" y2="12" />}}</svg> }.build();
            (*state).clone()
        }
        "git-compare" => {
            let state = view! { <svg>{view!{<circle cx="18" cy="18" r="3" />}}{view!{<circle cx="6" cy="6" r="3" />}}{view!{<path d="M13 6h3a2 2 0 0 1 2 2v7" />}}{view!{<path d="M11 18H8a2 2 0 0 1-2-2V9" />}}</svg> }.build();
            (*state).clone()
        }
        "git-fork" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="18" r="3" />}}{view!{<circle cx="6" cy="6" r="3" />}}{view!{<circle cx="18" cy="6" r="3" />}}{view!{<path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9" />}}{view!{<path d="M12 12v3" />}}</svg> }.build();
            (*state).clone()
        }
        "git-merge" => {
            let state = view! { <svg>{view!{<circle cx="18" cy="18" r="3" />}}{view!{<circle cx="6" cy="6" r="3" />}}{view!{<path d="M6 21V9a9 9 0 0 0 9 9" />}}</svg> }.build();
            (*state).clone()
        }
        "git-pull-request" => {
            let state = view! { <svg>{view!{<circle cx="18" cy="18" r="3" />}}{view!{<circle cx="6" cy="6" r="3" />}}{view!{<path d="M13 6h3a2 2 0 0 1 2 2v7" />}}{view!{<line x1="6" x2="6" y1="9" y2="21" />}}</svg> }.build();
            (*state).clone()
        }
        "git-pull-request-arrow" => {
            let state = view! { <svg>{view!{<circle cx="5" cy="6" r="3" />}}{view!{<path d="M5 9v12" />}}{view!{<circle cx="19" cy="18" r="3" />}}{view!{<path d="m15 9-3-3 3-3" />}}{view!{<path d="M12 6h5a2 2 0 0 1 2 2v7" />}}</svg> }.build();
            (*state).clone()
        }
        "grip-vertical" => {
            let state = view! { <svg>{view!{<circle cx="9" cy="12" r="1" />}}{view!{<circle cx="9" cy="5" r="1" />}}{view!{<circle cx="9" cy="19" r="1" />}}{view!{<circle cx="15" cy="12" r="1" />}}{view!{<circle cx="15" cy="5" r="1" />}}{view!{<circle cx="15" cy="19" r="1" />}}</svg> }.build();
            (*state).clone()
        }
        "history" => {
            let state = view! { <svg>{view!{<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />}}{view!{<path d="M3 3v5h5" />}}{view!{<path d="M12 7v5l4 2" />}}</svg> }.build();
            (*state).clone()
        }
        "link-2" => {
            let state = view! { <svg>{view!{<path d="M9 17H7A5 5 0 0 1 7 7h2" />}}{view!{<path d="M15 7h2a5 5 0 1 1 0 10h-2" />}}{view!{<line x1="8" x2="16" y1="12" y2="12" />}}</svg> }.build();
            (*state).clone()
        }
        "list-filter" => {
            let state = view! { <svg>{view!{<path d="M2 5h20" />}}{view!{<path d="M6 12h12" />}}{view!{<path d="M9 19h6" />}}</svg> }.build();
            (*state).clone()
        }
        "list-ordered" => {
            let state = view! { <svg>{view!{<path d="M11 5h10" />}}{view!{<path d="M11 12h10" />}}{view!{<path d="M11 19h10" />}}{view!{<path d="M4 4h1v5" />}}{view!{<path d="M4 9h2" />}}{view!{<path d="M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02" />}}</svg> }.build();
            (*state).clone()
        }
        "loader" => {
            let state = view! { <svg>{view!{<path d="M12 2v4" />}}{view!{<path d="m16.2 7.8 2.9-2.9" />}}{view!{<path d="M18 12h4" />}}{view!{<path d="m16.2 16.2 2.9 2.9" />}}{view!{<path d="M12 18v4" />}}{view!{<path d="m4.9 19.1 2.9-2.9" />}}{view!{<path d="M2 12h4" />}}{view!{<path d="m4.9 4.9 2.9 2.9" />}}</svg> }.build();
            (*state).clone()
        }
        "lock-keyhole" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="16" r="1" />}}{view!{<rect x="3" y="10" width="18" height="12" rx="2" />}}{view!{<path d="M7 10V7a5 5 0 0 1 10 0v3" />}}</svg> }.build();
            (*state).clone()
        }
        "minus" => {
            let state = view! { <svg>{view!{<path d="M5 12h14" />}}</svg> }.build();
            (*state).clone()
        }
        "monitor" => {
            let state = view! { <svg>{view!{<rect width="20" height="14" x="2" y="3" rx="2" />}}{view!{<line x1="8" x2="16" y1="21" y2="21" />}}{view!{<line x1="12" x2="12" y1="17" y2="21" />}}</svg> }.build();
            (*state).clone()
        }
        "moon" => {
            let state = view! { <svg>{view!{<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" />}}</svg> }.build();
            (*state).clone()
        }
        "palette" => {
            let state = view! { <svg>{view!{<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z" />}}{view!{<circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />}}{view!{<circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />}}{view!{<circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />}}{view!{<circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />}}</svg> }.build();
            (*state).clone()
        }
        "panel-left-close" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M9 3v18" />}}{view!{<path d="m16 15-3-3 3-3" />}}</svg> }.build();
            (*state).clone()
        }
        "panel-top-open" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M3 9h18" />}}{view!{<path d="m15 14-3 3-3-3" />}}</svg> }.build();
            (*state).clone()
        }
        "panels-top-left" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M3 9h18" />}}{view!{<path d="M9 21V9" />}}</svg> }.build();
            (*state).clone()
        }
        "pencil-line" => {
            let state = view! { <svg>{view!{<path d="M13 21h8" />}}{view!{<path d="m15 5 4 4" />}}{view!{<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />}}</svg> }.build();
            (*state).clone()
        }
        "plus" => {
            let state =
                view! { <svg>{view!{<path d="M5 12h14" />}}{view!{<path d="M12 5v14" />}}</svg> }
                    .build();
            (*state).clone()
        }
        "refresh-cw" => {
            let state = view! { <svg>{view!{<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />}}{view!{<path d="M21 3v5h-5" />}}{view!{<path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />}}{view!{<path d="M8 16H3v5" />}}</svg> }.build();
            (*state).clone()
        }
        "rows-2" => {
            let state = view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}{view!{<path d="M3 12h18" />}}</svg> }.build();
            (*state).clone()
        }
        "save" => {
            let state = view! { <svg>{view!{<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />}}{view!{<path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" />}}{view!{<path d="M7 3v4a1 1 0 0 0 1 1h7" />}}</svg> }.build();
            (*state).clone()
        }
        "search" => {
            let state = view! { <svg>{view!{<path d="m21 21-4.34-4.34" />}}{view!{<circle cx="11" cy="11" r="8" />}}</svg> }.build();
            (*state).clone()
        }
        "settings" => {
            let state = view! { <svg>{view!{<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" />}}{view!{<circle cx="12" cy="12" r="3" />}}</svg> }.build();
            (*state).clone()
        }
        "settings-2" => {
            let state = view! { <svg>{view!{<path d="M14 17H5" />}}{view!{<path d="M19 7h-9" />}}{view!{<circle cx="17" cy="17" r="3" />}}{view!{<circle cx="7" cy="7" r="3" />}}</svg> }.build();
            (*state).clone()
        }
        "shield-off" => {
            let state = view! { <svg>{view!{<path d="m2 2 20 20" />}}{view!{<path d="M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71" />}}{view!{<path d="M9.309 3.652A12.252 12.252 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a9.784 9.784 0 0 1-.08 1.264" />}}</svg> }.build();
            (*state).clone()
        }
        "shield-question-mark" => {
            let state = view! { <svg>{view!{<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />}}{view!{<path d="M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3" />}}{view!{<path d="M12 17h.01" />}}</svg> }.build();
            (*state).clone()
        }
        "square" => {
            let state =
                view! { <svg>{view!{<rect width="18" height="18" x="3" y="3" rx="2" />}}</svg> }
                    .build();
            (*state).clone()
        }
        "star" => {
            let state = view! { <svg>{view!{<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />}}</svg> }.build();
            (*state).clone()
        }
        "sun" => {
            let state = view! { <svg>{view!{<circle cx="12" cy="12" r="4" />}}{view!{<path d="M12 2v2" />}}{view!{<path d="M12 20v2" />}}{view!{<path d="m4.93 4.93 1.41 1.41" />}}{view!{<path d="m17.66 17.66 1.41 1.41" />}}{view!{<path d="M2 12h2" />}}{view!{<path d="M20 12h2" />}}{view!{<path d="m6.34 17.66-1.41 1.41" />}}{view!{<path d="m19.07 4.93-1.41 1.41" />}}</svg> }.build();
            (*state).clone()
        }
        "tag" => {
            let state = view! { <svg>{view!{<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />}}{view!{<circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />}}</svg> }.build();
            (*state).clone()
        }
        "trash-2" => {
            let state = view! { <svg>{view!{<path d="M10 11v6" />}}{view!{<path d="M14 11v6" />}}{view!{<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />}}{view!{<path d="M3 6h18" />}}{view!{<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />}}</svg> }.build();
            (*state).clone()
        }
        "undo-2" => {
            let state = view! { <svg>{view!{<path d="M9 14 4 9l5-5" />}}{view!{<path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />}}</svg> }.build();
            (*state).clone()
        }
        "upload" => {
            let state = view! { <svg>{view!{<path d="M12 3v12" />}}{view!{<path d="m17 8-5-5-5 5" />}}{view!{<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />}}</svg> }.build();
            (*state).clone()
        }
        "x" => {
            let state = view! { <svg>{view!{<path d="M18 6 6 18" />}}{view!{<path d="m6 6 12 12" />}}</svg> }.build();
            (*state).clone()
        }
        _ => {
            let state = view! { <svg /> }.build();
            (*state).clone()
        }
    }
}
