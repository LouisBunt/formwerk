use super::*;

fn basis() -> Value {
    json!({"punkte":[
        {"id":"a","x":0.,"y":0.,"fest":true},
        {"id":"b","x":10.,"y":0.},
        {"id":"c","x":0.,"y":10.},
        {"id":"d","x":10.,"y":10.}
    ],"elemente":[{"id":"l","typ":"linie","a":"a","b":"b"}]})
}
fn antwort(v: &Value) -> Value {
    serde_json::from_str(&loesen(&v.to_string())).unwrap()
}

#[test]
fn alle_sechs_kurven_und_flags_laufen_verlustfrei_rund() {
    let mut v = basis();
    v["elemente"] = json!([
        {"id":"l","typ":"linie","a":"a","b":"b","konstruktion":true,"umgekehrt":true,"fest":true,"mittellinie":true,"unendlich":true},
        {"id":"k","typ":"kreis","mittelpunkt":"a","radius":5.},
        {"id":"r","typ":"bogen","mittelpunkt":"a","a":"b","b":"c","umgekehrt":true},
        {"id":"e","typ":"ellipse","mittelpunkt":"a","hauptachse":"b","radius":4.},
        {"id":"s","typ":"spline","punkte":["a","b","c","d"],"kontrollpunkte":true,"grad":3},
        {"id":"q","typ":"kegelschnitt","a":"b","b":"c","scheitel":"d","rho":0.5}
    ]);
    let sk = modell(&v).unwrap();
    assert_eq!(sk.curves.len(), 6);
    let export = ausgabe(&sk);
    let wieder = modell(&export).unwrap();
    assert_eq!(sk.points, wieder.points);
    assert_eq!(sk.curves, wieder.curves);
    assert_eq!(ausgabe(&wieder), export);
}

#[test]
fn musterpunkt_richtungen_und_optional_center_behalten_string_ids() {
    let mut v = basis();
    v["bedingungen"] = json!([
        {"id":"m1","typ":"musterpunkt","p":"c","q":"d","center":"a","angle":0.,"offset":{"x":0.,"y":0.},"directions":[["l",{"x":10.,"y":0.}],null]},
        {"id":"m2","typ":"musterpunkt","p":"a","q":"b","center":null,"angle":0.,"offset":{"x":10.,"y":0.}}
    ]);
    let sk = modell(&v).unwrap();
    let export = ausgabe(&sk);
    assert_eq!(export["bedingungen"][0]["directions"][0][0], "l");
    assert_eq!(export["bedingungen"][0]["center"], "a");
    assert_eq!(export["bedingungen"][1]["center"], Value::Null);
    assert_eq!(modell(&export).unwrap().constraints, sk.constraints);
}

#[test]
fn referenzmass_misst_ohne_die_geometrie_zu_treiben() {
    let mut v = basis();
    v["punkte"][1]["fest"] = json!(true);
    v["bedingungen"] = json!([{"id":"ref","typ":"laenge","l":"l","wert":99.,"driven":true,"param":"breite","text":{"x":1.,"y":2.}}]);
    let r = antwort(&v);
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["modell"]["punkte"][2]["x"], 10.);
    let b = &r["modell"]["bedingungen"][0];
    assert_eq!(b["driven"], true);
    assert_eq!(b["param"], "breite");
    assert_eq!(b["text"], json!({"x":1.,"y":2.}));
    assert_eq!(b["wert"], 10.);
    assert!(modell(&r["modell"]).unwrap().constraints[0].driven);
}

#[test]
fn ellipsenradius_wird_als_kleine_halbachse_geloest() {
    let mut v = basis();
    v["punkte"][1]["fest"] = json!(true);
    v["elemente"] =
        json!([{"id":"e","typ":"ellipse","mittelpunkt":"a","hauptachse":"b","radius":4.}]);
    v["bedingungen"] = json!([{"id":"minor","typ":"radius","c":"e","wert":3.}]);
    let r = antwort(&v);
    assert_eq!(r["ok"], true, "{r}");
    assert!((r["modell"]["elemente"][0]["radius"].as_f64().unwrap() - 3.).abs() < 1e-7);
}

#[test]
fn falsche_ids_und_richtungsindizes_werden_als_datenfehler_gemeldet() {
    let mut faelle = vec![Value::Null, json!([]), json!(false), json!(42)];
    let mut v = basis();
    v["elemente"][0]["a"] = json!("fehlt");
    faelle.push(v);
    let mut v = basis();
    v["elemente"][0]["b"] = json!(2);
    faelle.push(v);
    let mut v = basis();
    v["punkte"][1]["id"] = json!("a");
    faelle.push(v);
    let mut v = basis();
    v["elemente"][0]["id"] = json!("a");
    faelle.push(v);
    let mut v = basis();
    v["punkte"][1]["id"] = json!("");
    faelle.push(v);
    let mut v = basis();
    v["bedingungen"] = json!([{"id":"h","typ":"waagrecht","l":0}]);
    faelle.push(v);
    let mut v = basis();
    v["bedingungen"] = json!([{"id":"h","typ":"waagrecht","l":"a"}]);
    faelle.push(v);
    let mut v = basis();
    v["bedingungen"] = json!([{"id":"m","typ":"musterpunkt","p":"c","q":"d","center":null,"angle":0.,"offset":{"x":0.,"y":0.},"directions":[[0,[1.,0.]],null]}]);
    faelle.push(v);
    let mut v = basis();
    v["bedingungen"] = json!([{"id":"m","typ":"musterpunkt","p":"c","q":"d","center":null,"angle":0.,"offset":{"x":0.,"y":0.},"directions":[[],null]}]);
    faelle.push(v);
    for v in faelle {
        let r = antwort(&v);
        assert_eq!(r["ok"], false, "{v}: {r}");
        assert_eq!(r["fehler"]["code"], "ungueltig", "{v}: {r}");
    }
}

#[test]
fn nulllinie_und_entartete_boegen_werden_abgewiesen() {
    let mut faelle = Vec::new();
    let mut v = basis();
    v["elemente"][0]["b"] = json!("a");
    faelle.push(v);
    let mut v = basis();
    v["punkte"][1]["x"] = json!(0.);
    faelle.push(v);
    let mut v = basis();
    v["elemente"] = json!([{"id":"r","typ":"bogen","mittelpunkt":"a","a":"a","b":"c"}]);
    faelle.push(v);
    let mut v = basis();
    v["elemente"] = json!([{"id":"r","typ":"bogen","mittelpunkt":"a","a":"b","b":"b"}]);
    faelle.push(v);
    let mut v = basis();
    v["punkte"][1]["x"] = json!(0.);
    v["elemente"] = json!([{ "id":"r","typ":"bogen","mittelpunkt":"a","a":"b","b":"c"}]);
    faelle.push(v);
    for v in faelle {
        assert!(modell(&v).is_err(), "Entartete Geometrie akzeptiert: {v}");
        assert_eq!(antwort(&v)["fehler"]["code"], "ungueltig");
    }
}

#[test]
fn direkter_solver_und_json_sind_in_fuenf_massfaellen_identisch() {
    for art in [
        "abstand_x",
        "abstand_y",
        "abstand",
        "laenge",
        "linienwinkel",
    ] {
        let mut v = basis();
        // Nur Ursprung und beweglicher Endpunkt: analytisch einfacher Vergleich.
        v["punkte"] = json!([{"id":"a","x":0.,"y":0.,"fest":true},{"id":"b","x":10.,"y":4.}]);
        let (kind, bedingung) = match art {
            "abstand_x" => (
                ConstraintKind::DistanceX {
                    p: 1,
                    q: 2,
                    value: 20.,
                },
                json!({"p":"a","q":"b","wert":20.}),
            ),
            "abstand_y" => (
                ConstraintKind::DistanceY {
                    p: 1,
                    q: 2,
                    value: 8.,
                },
                json!({"p":"a","q":"b","wert":8.}),
            ),
            "abstand" => (
                ConstraintKind::Distance {
                    p: 1,
                    q: 2,
                    value: 15.,
                },
                json!({"p":"a","q":"b","wert":15.}),
            ),
            "laenge" => (
                ConstraintKind::Length { l: 0, value: 15. },
                json!({"l":"l","wert":15.}),
            ),
            _ => (
                ConstraintKind::LineAngle { l: 0, value: 0.5 },
                json!({"l":"l","wert":0.5}),
            ),
        };
        let mut b = bedingung;
        b["id"] = json!("mass");
        b["typ"] = json!(art);
        v["bedingungen"] = json!([b]);
        let mut direkt = Sketch::new();
        let a = direkt.add_point(Vec2::ZERO, Some("a")).unwrap();
        let b = direkt.add_point(Vec2::new(10., 4.), Some("b")).unwrap();
        direkt.points[a].fixed = true;
        direkt.add_line_pts(a, b, Some("l")).unwrap();
        direkt.add_constraint(kind, None).unwrap();
        let native = solidcraft_sketch::solve(&mut direkt);
        let r = antwort(&v);
        assert_eq!(r["ok"], native.ok(), "{art}: {r}");
        let parsed = modell(&r["modell"]).unwrap();
        assert_eq!(parsed.points, direkt.points, "{art}");
        assert_eq!(r["freiheitsgrade"].as_u64(), Some(native.dof as u64));
    }
}
