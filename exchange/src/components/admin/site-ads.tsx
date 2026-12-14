"use client";

import { useEffect, useState } from "react";

export default function SiteAds({ refresh }: { refresh: number }) {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        setEnabled(null);
        setNotice("Loading ad settings…");
        fetch("/api/site-ads", { signal: controller.signal })
            .then(async response => {
                if (!response.ok) throw new Error();
                const data = await response.json();
                setEnabled(data.enabled);
                setNotice("");
            })
            .catch(() => {
                if (!controller.signal.aborted) setNotice("Could not load ad settings. Use Refresh to try again.");
            });
        return () => controller.abort();
    }, [refresh]);

    async function change(next: boolean) {
        setBusy(true);
        setNotice("Saving…");
        try {
            const response = await fetch("/api/admin/site-ads", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ enabled: next })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            setEnabled(data.enabled);
            setNotice(data.enabled ? "Ads are on." : "Ads are off.");
        } catch (error) {
            setNotice(error instanceof Error && error.message ? error.message : "Could not save the ad setting. Try again.");
        } finally {
            setBusy(false);
        }
    }

    return <section>
        <div className="admin-section-head"><div><h1>Advertising</h1><p>Show or hide the saved ad placements on public pages.</p></div></div>
        <div className="admin-panel">
            <label>
                <input type="checkbox" role="switch" checked={enabled === true} disabled={busy || enabled === null}
                    onChange={event => void change(event.target.checked)} /> Show ads
            </label>
            <p>Changes apply when visitors open or refresh a page.</p>
            <p role="status">{notice}</p>
        </div>
    </section>;
}
