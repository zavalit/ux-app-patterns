<script lang="ts">
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import Tabs from "@ux-app-patterns/design-system/tabs";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import { freshRequests, type RequestItem } from "../fixtures";
  type Persona = "Requester" | "Reviewer";
  let actor = $state<Persona | "Signed out">("Requester"),
    data = $state(freshRequests()),
    views = $state({
      Requester: { tab: "All", selected: 0 },
      Reviewer: { tab: "Pending", selected: 0 },
    }),
    title = $state(""),
    reason = $state(""),
    rejecting = $state(false),
    ascending = $state(true),
    message = $state("");
  let view = $derived(actor === "Signed out" ? null : views[actor]),
    item = $derived(data.find((r) => r.id === view?.selected)),
    permitted = $derived(
      data.filter(
        (r) =>
          actor === "Requester" ||
          (actor === "Reviewer" && r.status !== "Draft"),
      ),
    );
  function changeActor() {
    reason = "";
    rejecting = false;
    message = "";
  }
  function decide(status: RequestItem["status"]) {
    if (!item) return;
    if (
      status === "Pending"
        ? actor !== "Requester" || item.status !== "Draft"
        : actor !== "Reviewer" || item.status !== "Pending"
    )
      return;
    if (status === "Rejected" && !reason.trim()) return;
    item.status = status;
    item.reason = status === "Rejected" ? reason.trim() : "";
    message = item.title + " is " + status.toLowerCase();
    reason = "";
    rejecting = false;
  }
</script>

<Shell name="Request Approval" title="Request desk"
  >{#snippet actions()}<label
      >Demo actor <select bind:value={actor} onchange={changeActor}
        ><option>Requester</option><option>Reviewer</option><option
          >Signed out</option
        ></select
      ></label
    >{/snippet}
  {#if view && actor !== "Signed out"}<div class={s.columns}>
      <aside class={s.side}>
        <h2>{actor}</h2>
        {#if actor === "Requester"}<form
            class={s.stack}
            onsubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              const r: RequestItem = {
                id: Math.max(...data.map((x) => x.id), 0) + 1,
                title: title.trim(),
                status: "Draft",
                reason: "",
              };
              data.push(r);
              views.Requester.selected = r.id;
              views.Requester.tab = "All";
              message = "Draft created";
              title = "";
            }}
          >
            <label>Request title<input required bind:value={title} /></label
            ><Button type="submit" disabled={!title.trim()}>Create draft</Button
            >
          </form>{:else}<p>
            Review submitted requests and record a decision.
          </p>{/if}
      </aside>
      <section class={s.panel}>
        <h2>Requests</h2>
        <Tabs
          label="Request status"
          tabs={["All", "Pending", "Approved", "Rejected"]}
          bind:active={views[actor].tab}
          manual
          >{#snippet panel(tab: string)}
            <div class={s.scroll}>
              <table aria-label="Requests">
                <thead
                  ><tr
                    ><th aria-sort={ascending ? "ascending" : "descending"}
                      ><button onclick={() => (ascending = !ascending)}
                        >Request title</button
                      ></th
                    ><th>Status</th></tr
                  ></thead
                ><tbody
                  >{#each permitted
                    .filter((r) => tab === "All" || r.status === tab)
                    .sort((a, b) => (ascending ? 1 : -1) * a.title.localeCompare(b.title)) as r (r.id)}<tr
                      ><td
                        ><button
                          onclick={() => {
                            if (view) view.selected = r.id;
                            reason = "";
                            rejecting = false;
                          }}>{r.title}</button
                        ></td
                      ><td>{r.status}</td></tr
                    >{/each}</tbody
                >
              </table>
            </div>{/snippet}</Tabs
        >
        {#if item && permitted.some((r) => r.id === item?.id)}<section
            class={s.stack}
            aria-label="Selected request"
          >
            <h2>{item.title}</h2>
            <p>{item.status}{item.reason ? " · " + item.reason : ""}</p>
            {#if actor === "Requester" && item.status === "Draft"}<Button
                primary
                onclick={() => decide("Pending")}>Submit request</Button
              >{:else if actor === "Reviewer" && item.status === "Pending"}<div
                class={s.row}
              >
                <Button primary onclick={() => decide("Approved")}
                  >Approve</Button
                ><Button onclick={() => (rejecting = true)}>Reject</Button>
              </div>
              {#if rejecting}<label>Reason <input bind:value={reason} /></label
                ><Button
                  disabled={!reason.trim()}
                  onclick={() => decide("Rejected")}>Confirm rejection</Button
                >{/if}{/if}
          </section>{/if}
      </section>
    </div>{:else}<section class={s.panel}>
      <h2>Signed out</h2>
      <p>Select a demo actor to open the request desk.</p>
    </section>{/if}
  <p role="status">{message}</p></Shell
>
