//! Konstruktionen über die unveränderten SolidCraft-APIs.
use solidcraft_sketch::{CurveKind, OffsetChain, Sketch};
use std::collections::BTreeSet;

/// Positive Abstände zeigen nach links entlang der angegebenen Konturreihenfolge.
/// Die Liste muss eine zusammenhängende, bereits sortierte Kurvenkette sein.
pub fn versatz(sk: &mut Sketch, ids: &[String], abstand: f64) -> Result<(), String> {
    if ids.is_empty() || !abstand.is_finite() || abstand.abs() < 1e-12 {
        return Err(
            "Versatz benötigt eine Kontur und einen endlichen Abstand ungleich null".into(),
        );
    }
    let mut gesehen = BTreeSet::new();
    let indices = ids
        .iter()
        .map(|id| {
            if !gesehen.insert(id) {
                return Err(format!("Doppelte Konturkurve: {id}"));
            }
            sk.curve_index(id)
                .ok_or_else(|| format!("Unbekannte Konturkurve: {id}"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut kandidat = sk.clone();
    if indices.len() == 1 {
        let i = indices[0];
        if kandidat.curves[i].kind.is_freeform() {
            kandidat
                .offset_freeform(i, true, abstand)
                .map_err(|e| e.to_string())?;
            *sk = kandidat;
            return Ok(());
        }
    }
    let enden = |i: usize| {
        kandidat.curves[i]
            .kind
            .ends()
            .and_then(|(a, b)| Some((kandidat.point(a)?, kandidat.point(b)?)))
    };
    let mut ordnung = Vec::new();
    let mut geschlossen = matches!(kandidat.curves[indices[0]].kind, CurveKind::Circle { .. });
    if geschlossen && indices.len() != 1 {
        return Err("Ein Kreis bildet eine eigene Kontur".into());
    }
    if geschlossen {
        ordnung.push((indices[0], true));
    } else {
        let (a, b) = enden(indices[0]).ok_or("Die Konturkurve besitzt keine offenen Endpunkte")?;
        let vorwaerts = if indices.len() > 1 {
            let (c, d) =
                enden(indices[1]).ok_or("Die Konturkurve besitzt keine offenen Endpunkte")?;
            if b.dist(c) < 1e-6 || b.dist(d) < 1e-6 {
                true
            } else if a.dist(c) < 1e-6 || a.dist(d) < 1e-6 {
                false
            } else {
                return Err("Die Kontur ist nicht zusammenhängend".into());
            }
        } else {
            true
        };
        let anfang = if vorwaerts { a } else { b };
        let mut ende = if vorwaerts { b } else { a };
        ordnung.push((indices[0], vorwaerts));
        for &i in indices.iter().skip(1) {
            let (a, b) = enden(i).ok_or("Die Konturkurve besitzt keine offenen Endpunkte")?;
            let vorwaerts = if ende.dist(a) < 1e-6 {
                true
            } else if ende.dist(b) < 1e-6 {
                false
            } else {
                return Err("Konturkurven müssen zusammenhängend sortiert sein".into());
            };
            ende = if vorwaerts { b } else { a };
            ordnung.push((i, vorwaerts));
        }
        geschlossen = ende.dist(anfang) < 1e-6;
    }
    if indices
        .iter()
        .any(|i| kandidat.curves[*i].kind.is_freeform())
    {
        kandidat
            .offset_freeform_chain(&ordnung, abstand)
            .map_err(|e| e.to_string())?;
    } else {
        let quellen = ordnung
            .iter()
            .map(|(i, v)| (kandidat.curves[*i].id.clone(), *v))
            .collect::<Vec<_>>();
        if geschlossen
            && kandidat
                .convex_offset_supported(&quellen)
                .map_err(|e| e.to_string())?
        {
            kandidat
                .add_convex_offset(quellen, abstand)
                .map_err(|e| e.to_string())?;
        } else {
            let mut ausgaben = Vec::new();
            for &(i, vorwaerts) in &ordnung {
                let kind = kandidat.curves[i].kind.clone();
                let neu = match kind {
                    CurveKind::Line { a, b } => {
                        let (a, b) = if vorwaerts { (a, b) } else { (b, a) };
                        kandidat.add_line(
                            kandidat.points[a].pos,
                            kandidat.points[b].pos,
                            None,
                            None,
                            None,
                        )
                    }
                    CurveKind::Arc { c, a, b } => kandidat.add_arc(
                        kandidat.points[c].pos,
                        kandidat.points[a].pos,
                        kandidat.points[b].pos,
                        [Some(c), None, None],
                        None,
                    ),
                    CurveKind::Circle { c, r } => {
                        kandidat.add_circle(kandidat.points[c].pos, r, Some(c), None)
                    }
                    _ => {
                        return Err(
                            "Diese Konturart unterstützt keinen analytischen Versatz".into()
                        );
                    }
                }
                .map_err(|e| e.to_string())?;
                ausgaben.push(kandidat.curves[neu].id.clone());
            }
            kandidat.offsets.push(OffsetChain {
                sources: quellen,
                outputs: ausgaben,
                distance: abstand,
                closed: geschlossen,
                topology: None,
            });
            kandidat.refresh_offsets().map_err(|e| e.to_string())?;
        }
    }
    *sk = kandidat;
    Ok(())
}

/// `construct.rs` erzeugt Solver-Startwerte; SolidCraft stellt dort keine
/// öffentliche Funktion zur Umwandlung einer Ecke in Rundung/Fase bereit.
pub fn ecke(sk: &mut Sketch, punkt: &str, optionen: &serde_json::Value) -> Result<(), String> {
    if sk.point_index(punkt).is_none() {
        return Err(format!("Unbekannter Eckpunkt: {punkt}"));
    }
    let wert = optionen
        .get("radius")
        .or_else(|| optionen.get("fase"))
        .and_then(serde_json::Value::as_f64);
    if !wert.is_some_and(|v| v.is_finite() && v > 0.0) {
        return Err("Ecke benötigt einen positiven Radius oder eine positive Fase".into());
    }
    Err(
        "Ecken abrunden/abfasen wird von der öffentlichen SolidCraft-Sketch-API nicht unterstützt"
            .into(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use solidcraft_geom::Vec2;
    #[test]
    fn linienversatz_analytisch_und_assoziativ() {
        let mut sk = Sketch::new();
        sk.add_line(
            Vec2::new(0., 0.),
            Vec2::new(40., 0.),
            None,
            None,
            Some("kante"),
        )
        .unwrap();
        versatz(&mut sk, &["kante".into()], 3.).unwrap();
        let CurveKind::Line { a, b } = sk.curves[1].kind else {
            panic!("Linie erwartet")
        };
        assert_eq!(sk.points[a].pos, Vec2::new(0., 3.));
        assert_eq!(sk.points[b].pos, Vec2::new(40., 3.));
        let CurveKind::Line { a: quelle, .. } = sk.curves[0].kind else {
            panic!("Linie erwartet")
        };
        sk.points[quelle].pos.y = 2.;
        sk.refresh_offsets().unwrap();
        assert!((sk.points[a].pos.dist(sk.points[quelle].pos) - 3.).abs() < 1e-8);
    }
    #[test]
    fn kreisversatz_und_fehler_sind_atomar() {
        let mut sk = Sketch::new();
        sk.add_circle(Vec2::new(3., 4.), 10., None, Some("kreis"))
            .unwrap();
        versatz(&mut sk, &["kreis".into()], 2.).unwrap();
        assert_eq!(sk.radius(1), Some(8.));
        let vorher = serde_json::to_string(&sk).unwrap();
        assert!(versatz(&mut sk, &["kreis".into()], 20.).is_err());
        assert_eq!(serde_json::to_string(&sk).unwrap(), vorher);
    }
    #[test]
    fn rechteck_positiv_nach_innen() {
        let mut sk = Sketch::new();
        let ecken = [
            Vec2::new(0., 0.),
            Vec2::new(40., 0.),
            Vec2::new(40., 20.),
            Vec2::new(0., 20.),
        ];
        let mut ids = Vec::new();
        for i in 0..4 {
            let index = sk
                .add_line(ecken[i], ecken[(i + 1) % 4], None, None, None)
                .unwrap();
            ids.push(sk.curves[index].id.clone());
        }
        versatz(&mut sk, &ids, 2.).unwrap();
        let CurveKind::Line { a, b } = sk.curves[4].kind else {
            panic!("Linie erwartet")
        };
        assert_eq!(sk.points[a].pos, Vec2::new(2., 2.));
        assert_eq!(sk.points[b].pos, Vec2::new(38., 2.));
    }
}
