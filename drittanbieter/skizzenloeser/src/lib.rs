//! Schmale JSON-Grenze: externe IDs werden ausschließlich nach erfolgreicher Prüfung aufgelöst.
use serde_json::{Value, json};
use solidcraft_geom::Vec2;
use solidcraft_sketch::{
    Analysis, Budget, ConstraintKind, CurveKind, Hold, Sketch, SolveReport, SolveStatus,
};
use wasm_bindgen::prelude::*;
mod konstruktion;
type Antwort<T> = Result<T, String>;

fn text<'a>(v: &'a Value, k: &str) -> Antwort<&'a str> {
    v.get(k)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("String fehlt: {k}"))
}
fn zahl(v: &Value, k: &str) -> Antwort<f64> {
    v.get(k)
        .and_then(Value::as_f64)
        .filter(|x| x.is_finite())
        .ok_or_else(|| format!("Endliche Zahl fehlt: {k}"))
}
fn liste<'a>(v: &'a Value, k: &str) -> Antwort<&'a [Value]> {
    match v.get(k) {
        None => Ok(&[]),
        Some(Value::Array(a)) => Ok(a),
        _ => Err(format!("Liste erwartet: {k}")),
    }
}
fn flag(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}
fn punkt(sk: &Sketch, v: &Value, k: &str) -> Antwort<usize> {
    let id = text(v, k)?;
    sk.point_index(id)
        .ok_or_else(|| format!("Unbekannter Punkt {id}"))
}
fn kurve(sk: &Sketch, v: &Value, k: &str) -> Antwort<usize> {
    let id = text(v, k)?;
    sk.curve_index(id)
        .ok_or_else(|| format!("Unbekanntes Element {id}"))
}
fn zuordnung() -> &'static Value {
    static MAP: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    MAP.get_or_init(|| {
        serde_json::from_str(include_str!("../zuordnung.json")).unwrap_or(Value::Null)
    })
}
fn vektor(v: &Value) -> Antwort<Value> {
    if v.is_object() {
        Ok(json!([zahl(v, "x")?, zahl(v, "y")?]))
    } else {
        let p: Vec2 = serde_json::from_value(v.clone()).map_err(|e| e.to_string())?;
        Ok(json!(p))
    }
}
fn position(v: &Value) -> Value {
    match serde_json::from_value::<Vec2>(v.clone()) {
        Ok(p) => json!({"x":p.x,"y":p.y}),
        Err(_) => Value::Null,
    }
}
fn modell(v: &Value) -> Antwort<Sketch> {
    if !v.is_object() {
        return Err("Modell muss ein Objekt sein".into());
    }
    if liste(v, "elemente")?.len() > solidcraft_sketch::MAX_CURVES {
        return Err("Zu viele Elemente".into());
    }
    let mut sk = Sketch::new();
    let mut ids = std::collections::BTreeSet::new();
    ids.insert("origin".to_string());
    let mut origin_gesehen = false;
    for p in liste(v, "punkte")? {
        let id = text(p, "id")?;
        let pos = Vec2::new(zahl(p, "x")?, zahl(p, "y")?);
        if id == "origin" {
            if origin_gesehen || pos != Vec2::ZERO || p.get("fest") == Some(&Value::Bool(false)) {
                return Err("origin muss einmalig und fest bei (0,0) liegen".into());
            }
            origin_gesehen = true;
            continue;
        }
        if !ids.insert(id.into()) {
            return Err(format!("Doppelte ID {id}"));
        }
        let i = sk.add_point(pos, Some(id)).map_err(|e| e.to_string())?;
        sk.points[i].fixed = flag(p, "fest");
    }
    for c in liste(v, "elemente")? {
        let id = text(c, "id")?;
        if !ids.insert(id.into()) {
            return Err(format!("Doppelte ID {id}"));
        }
        let radius = || -> Antwort<f64> {
            let r = zahl(c, "radius")?;
            if r <= 0.0 || r > solidcraft_sketch::MAX_COORD {
                Err("Radius außerhalb des Wertebereichs".into())
            } else {
                Ok(r)
            }
        };
        let kind = match text(c, "typ")? {
            "linie" => CurveKind::Line {
                a: punkt(&sk, c, "a")?,
                b: punkt(&sk, c, "b")?,
            },
            "kreis" => CurveKind::Circle {
                c: punkt(&sk, c, "mittelpunkt")?,
                r: radius()?,
            },
            "bogen" => CurveKind::Arc {
                c: punkt(&sk, c, "mittelpunkt")?,
                a: punkt(&sk, c, "a")?,
                b: punkt(&sk, c, "b")?,
            },
            "ellipse" => CurveKind::Ellipse {
                c: punkt(&sk, c, "mittelpunkt")?,
                m: punkt(&sk, c, "hauptachse")?,
                r: radius()?,
            },
            "spline" => CurveKind::Spline {
                pts: liste(c, "punkte")?
                    .iter()
                    .map(|p| punkt(&sk, &json!({"p":p}), "p"))
                    .collect::<Antwort<_>>()?,
                control: flag(c, "kontrollpunkte"),
                degree: match c.get("grad") {
                    None => 3,
                    Some(n) => u8::try_from(n.as_u64().ok_or("Ungültiger Splinegrad")?)
                        .map_err(|_| "Ungültiger Splinegrad")?,
                },
                periodic: flag(c, "periodisch"),
            },
            "kegelschnitt" => CurveKind::Conic {
                a: punkt(&sk, c, "a")?,
                b: punkt(&sk, c, "b")?,
                apex: punkt(&sk, c, "scheitel")?,
                rho: zahl(c, "rho")?,
            },
            t => return Err(format!("Unbekannter Elementtyp {t}")),
        };
        match &kind {
            CurveKind::Line { a, b }
                if a == b || sk.points[*a].pos.dist(sk.points[*b].pos) < 1e-9 =>
            {
                return Err("Linie benötigt zwei verschiedene Punkte".into());
            }
            CurveKind::Arc { c, a, b }
                if c == a
                    || c == b
                    || a == b
                    || sk.points[*c].pos.dist(sk.points[*a].pos) < 1e-9
                    || sk.points[*c].pos.dist(sk.points[*b].pos) < 1e-9 =>
            {
                return Err("Entarteter Bogen".into());
            }
            _ => {}
        }
        let i = sk.add_curve(kind, Some(id)).map_err(|e| e.to_string())?;
        sk.curves[i].construction = flag(c, "konstruktion");
        sk.curves[i].reversed = flag(c, "umgekehrt");
        sk.curves[i].fixed = flag(c, "fest");
        sk.curves[i].centerline = flag(c, "mittellinie");
        sk.curves[i].infinite = flag(c, "unendlich");
    }
    // Ketten verwenden ausschließlich die vom Wrapper ausgegebenen IDs und werden beim Refresh validiert.
    if let Some(z) = v.get("_zustand") {
        sk.offsets = serde_json::from_value(z.get("offsets").cloned().unwrap_or(json!([])))
            .map_err(|e| e.to_string())?;
        sk.freeform_offsets =
            serde_json::from_value(z.get("freeform_offsets").cloned().unwrap_or(json!([])))
                .map_err(|e| e.to_string())?;
    }
    let map = zuordnung();
    for b in liste(v, "bedingungen")? {
        let id = text(b, "id")?;
        if id.is_empty() || !ids.insert(id.into()) {
            return Err(format!("Ungültige/doppelte Bedingungs-ID {id}"));
        }
        let typ = text(b, "typ")?;
        let native = map["bedingungen"]
            .get(typ)
            .and_then(Value::as_str)
            .ok_or_else(|| format!("Unbekannte Bedingung {typ}"))?;
        let mut k = b.clone();
        let obj = k.as_object_mut().ok_or("Bedingung muss Objekt sein")?;
        obj.insert("type".into(), json!(native));
        if let Some(w) = obj.remove("wert") {
            obj.insert("value".into(), w);
        }
        for key in ["p", "q", "center"] {
            if let Some(val) = obj.get(key) {
                if !val.is_null() {
                    let i = punkt(&sk, &json!({key:val}), key)?;
                    obj.insert(key.into(), json!(i));
                }
            }
        }
        for key in ["a", "b", "l", "c"] {
            if let Some(val) = obj.get(key) {
                let i = kurve(&sk, &json!({key:val}), key)?;
                obj.insert(key.into(), json!(i));
            }
        }
        for key in ["offset", "text"] {
            if let Some(v) = obj.get_mut(key) {
                *v = vektor(v)?;
            }
        }
        if let Some(Value::Array(dirs)) = obj.get_mut("directions") {
            for dir in dirs {
                if let Some(pair) = dir.as_array_mut() {
                    let i = kurve(
                        &sk,
                        &json!({"c":pair.first().ok_or("Leere Richtung")?}),
                        "c",
                    )?;
                    pair[0] = json!(i);
                    if let Some(v) = pair.get_mut(1) {
                        *v = vektor(v)?;
                    }
                }
            }
        }
        let kind: ConstraintKind = serde_json::from_value(k).map_err(|e| e.to_string())?;
        if sk.constraints.len() >= solidcraft_sketch::MAX_CONSTRAINTS {
            return Err("Zu viele Bedingungen".into());
        }
        sk.validate(&kind).map_err(|e| e.to_string())?;
        sk.constraints.push(solidcraft_sketch::Constraint {
            id: id.into(),
            kind,
            param: b.get("param").and_then(Value::as_str).map(str::to_owned),
            driven: flag(b, "driven"),
            text: b
                .get("text")
                .map(|v| {
                    vektor(v).and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
                })
                .transpose()?,
        });
    }
    Ok(sk)
}

fn ausgabe(sk: &Sketch) -> Value {
    let map = zuordnung();
    let punkte: Vec<_> = sk
        .points
        .iter()
        .map(|p| json!({"id":p.id,"x":p.pos.x,"y":p.pos.y,"fest":p.fixed}))
        .collect();
    let pid = |i: usize| sk.points.get(i).map(|p| p.id.clone()).unwrap_or_default();
    let cid = |i: usize| sk.curves.get(i).map(|c| c.id.clone()).unwrap_or_default();
    let elemente:Vec<_>=sk.curves.iter().map(|c| {
        let mut v=match &c.kind {
            CurveKind::Line{a,b}=>json!({"typ":"linie","a":pid(*a),"b":pid(*b)}),
            CurveKind::Circle{c,r}=>json!({"typ":"kreis","mittelpunkt":pid(*c),"radius":r}),
            CurveKind::Arc{c,a,b}=>json!({"typ":"bogen","mittelpunkt":pid(*c),"a":pid(*a),"b":pid(*b)}),
            CurveKind::Ellipse{c,m,r}=>json!({"typ":"ellipse","mittelpunkt":pid(*c),"hauptachse":pid(*m),"radius":r}),
            CurveKind::Spline{pts,control,degree,periodic}=>json!({"typ":"spline","punkte":pts.iter().map(|i|pid(*i)).collect::<Vec<_>>(),"kontrollpunkte":control,"grad":degree,"periodisch":periodic}),
            CurveKind::Conic{a,b,apex,rho}=>json!({"typ":"kegelschnitt","a":pid(*a),"b":pid(*b),"scheitel":pid(*apex),"rho":rho}),
        };
        v["id"]=json!(c.id);v["fest"]=json!(c.fixed);v["konstruktion"]=json!(c.construction);v["umgekehrt"]=json!(c.reversed);v["mittellinie"]=json!(c.centerline);v["unendlich"]=json!(c.infinite);v
    }).collect();
    let bedingungen: Vec<_> = sk
        .constraints
        .iter()
        .map(|c| {
            let mut v = serde_json::to_value(c).unwrap_or(Value::Null);
            if let Some(obj) = v.as_object_mut() {
                let native = obj.remove("type").unwrap_or(Value::Null);
                let typ = map["bedingungen"]
                    .as_object()
                    .and_then(|m| m.iter().find(|(_, n)| **n == native))
                    .map(|(s, _)| s.clone())
                    .unwrap_or_default();
                obj.insert("typ".into(), json!(typ));
                if let Some(w) = obj.remove("value") {
                    obj.insert("wert".into(), w);
                }
                for key in ["p", "q", "center"] {
                    if let Some(i) = obj.get(key).and_then(Value::as_u64) {
                        obj.insert(key.into(), json!(pid(i as usize)));
                    }
                }
                for key in ["a", "b", "l", "c"] {
                    if let Some(i) = obj.get(key).and_then(Value::as_u64) {
                        obj.insert(key.into(), json!(cid(i as usize)));
                    }
                }
                for key in ["offset", "text"] {
                    if let Some(v) = obj.get_mut(key) {
                        *v = position(v);
                    }
                }
                if let Some(Value::Array(dirs)) = obj.get_mut("directions") {
                    for dir in dirs {
                        if let Some(pair) = dir.as_array_mut() {
                            if let Some(i) = pair.first().and_then(Value::as_u64) {
                                pair[0] = json!(cid(i as usize));
                            }
                            if let Some(v) = pair.get_mut(1) {
                                *v = position(v);
                            }
                        }
                    }
                }
            }
            v
        })
        .collect();
    json!({"punkte":punkte,"elemente":elemente,"bedingungen":bedingungen,"_zustand":{"offsets":sk.offsets,"freeform_offsets":sk.freeform_offsets}})
}
fn ergebnis(sk: &Sketch, r: SolveReport) -> Value {
    let ok = r.status == SolveStatus::Solved;
    let status = if !ok {
        "ueberbestimmt"
    } else if r.dof == 0 {
        "vollbestimmt"
    } else {
        "unterbestimmt"
    };
    let mut elemente = Vec::new();
    for (id, determined) in sk
        .points
        .iter()
        .map(|p| &p.id)
        .zip(r.point_determined.iter())
        .chain(
            sk.curves
                .iter()
                .map(|c| &c.id)
                .zip(r.curve_determined.iter()),
        )
    {
        elemente.push(json!({"id":id,"status":if !ok {"ueberbestimmt"} else if *determined {"vollbestimmt"} else {"unterbestimmt"},"freiheitsgrade":if *determined {Some(0)} else {None}}));
    }
    json!({"ok":ok,"modell":ausgabe(sk),"status":status,"freiheitsgrade":r.dof,"elemente":elemente,"widerspruechlich":r.failing,"ueberzaehlig":r.redundant,"fehler":if ok {Value::Null} else {json!({"code":"nicht_geloest","meldung":"Bedingungen nicht erfüllbar oder Rechenbudget überschritten","ids":r.failing})},"diagnose":{"iterationen":r.iterations,"maxRest":r.max_residual,"zuGross":r.oversized}})
}
fn grenze(f: impl FnOnce() -> Antwort<Value> + std::panic::UnwindSafe) -> String {
    let v = match std::panic::catch_unwind(f) {
        Ok(Ok(v)) => v,
        Ok(Err(m)) => {
            json!({"ok":false,"status":"fehler","fehler":{"code":"ungueltig","meldung":m,"ids":[]}})
        }
        Err(_) => {
            json!({"ok":false,"status":"fehler","fehler":{"code":"intern","meldung":"Interner Solverfehler","ids":[]}})
        }
    };
    serde_json::to_string(&v).unwrap_or_else(|_| "{\"ok\":false,\"status\":\"fehler\"}".into())
}
fn lesen(s: &str) -> Antwort<Sketch> {
    if s.len() > 8_000_000 {
        return Err("JSON zu groß".into());
    }
    modell(&serde_json::from_str::<Value>(s).map_err(|e| e.to_string())?)
}
#[wasm_bindgen]
pub fn loesen(s: &str) -> String {
    grenze(|| {
        let mut sk = lesen(s)?;
        let r = solidcraft_sketch::solve(&mut sk);
        Ok(ergebnis(&sk, r))
    })
}
#[wasm_bindgen]
pub fn ziehen(s: &str, element: &str, ziel: &str) -> String {
    grenze(|| {
        let mut sk = lesen(s)?;
        let z: Value = serde_json::from_str(ziel).map_err(|e| e.to_string())?;
        let target = Vec2::new(zahl(&z, "x")?, zahl(&z, "y")?);
        if target.x.abs() > solidcraft_sketch::MAX_COORD
            || target.y.abs() > solidcraft_sketch::MAX_COORD
        {
            return Err("Ziel außerhalb des Wertebereichs".into());
        }
        let bewegen = |sk: &mut Sketch| -> Antwort<bool> {
            let mut budget = Budget::frame();
            if let Some(i) = sk.point_index(element) {
                Ok(solidcraft_sketch::move_point_towards(
                    sk,
                    i,
                    target,
                    solidcraft_sketch::MAX_COORD,
                    Some(&mut budget),
                    |_, _| true,
                ))
            } else if let Some(i) = sk.curve_index(element) {
                match sk.curves[i].kind {
                    CurveKind::Line { .. } => Ok(solidcraft_sketch::move_line_towards(
                        sk,
                        i,
                        Vec2::new(0.5, 0.0),
                        target,
                        solidcraft_sketch::MAX_COORD,
                        Some(&mut budget),
                        |_, _| true,
                    )),
                    CurveKind::Circle { c, .. }
                    | CurveKind::Arc { c, .. }
                    | CurveKind::Ellipse { c, .. } => Ok(solidcraft_sketch::move_point_towards(
                        sk,
                        c,
                        target,
                        solidcraft_sketch::MAX_COORD,
                        Some(&mut budget),
                        |_, _| true,
                    )),
                    _ => Err("Ziehbares Element benötigt Linie oder Mittelpunkt".into()),
                }
            } else {
                Err(format!("Unbekanntes Ziehelement {element}"))
            }
        };
        // Der Cursor prüft die Lösbarkeit ohne vollständige Voranalyse. Nur eine ungelöste
        // Eingabe braucht den zusätzlichen Solve; gelöste Drag-Frames sparen diese Arbeit.
        if !bewegen(&mut sk)? {
            let vorab = solidcraft_sketch::solve_with(
                &mut sk,
                &Hold::default(),
                None,
                Analysis::StatusOnly,
                None,
            );
            if !vorab.ok() {
                return Ok(ergebnis(&sk, vorab));
            }
            bewegen(&mut sk)?;
        }
        let r =
            solidcraft_sketch::solve_with(&mut sk, &Hold::default(), None, Analysis::Freedom, None);
        Ok(ergebnis(&sk, r))
    })
}
#[wasm_bindgen]
pub fn profile(s: &str) -> String {
    grenze(|| {
        let sk = lesen(s)?;
        Ok(json!({"ok":true,"profile":solidcraft_sketch::find_profiles(&sk)}))
    })
}
#[wasm_bindgen]
pub fn versatz(s: &str, kontur: &str, abstand: f64) -> String {
    grenze(|| {
        let mut sk = lesen(s)?;
        let ids: Vec<String> = serde_json::from_str(kontur).map_err(|e| e.to_string())?;
        konstruktion::versatz(&mut sk, &ids, abstand)?;
        let r = solidcraft_sketch::solve(&mut sk);
        Ok(ergebnis(&sk, r))
    })
}
#[wasm_bindgen]
pub fn ecke(s: &str, punkt: &str, optionen: &str) -> String {
    grenze(|| {
        let mut sk = lesen(s)?;
        let o: Value = serde_json::from_str(optionen).map_err(|e| e.to_string())?;
        konstruktion::ecke(&mut sk, punkt, &o)?;
        let r = solidcraft_sketch::solve(&mut sk);
        Ok(ergebnis(&sk, r))
    })
}

#[cfg(test)]
mod json_tests;
