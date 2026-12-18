<script lang="ts">
  import { onMount } from "svelte";
  import DatePicker from "@ux-app-patterns/design-system/date-picker";
  import Shell from "@ux-app-patterns/design-system/shell";
  import Button from "@ux-app-patterns/design-system/button";
  import s from "@ux-app-patterns/design-system/layout.module.css";
  import w from "./Shop.module.css";
  import LayoutGrid from "@ux-app-patterns/design-system/layout-grid";
  import CatalogueNav from "./CatalogueNav.svelte";
  import MenuButton from "@ux-app-patterns/design-system/menu-button";
  import RegionLookup from "./RegionLookup.svelte";
  import Accordion from "@ux-app-patterns/design-system/accordion";
  import PrintCard from "./PrintCard.svelte";
  import PriceRange from "./PriceRange.svelte";
  import { products, regions, freshAddress, total } from "../fixtures";
  let { variant = "default" }: { variant?: string } = $props();
  let searchInput: HTMLInputElement;
  let cart = $state<Record<string, number>>({}),
    step = $state("catalogue"),
    search = $state(""),
    subjects = $state<string[]>([]),
    low = $state(0),
    high = $state(40),
    address = $state(freshAddress()),
    draft = $state(freshAddress()),
    delivery = $state(""),
    payment = $state(""),
    date = $state(""),
    pending = $state(false),
    failure = $state(""),
    receipt = $state(0),
    retry = false,
    attempts = 0,
    timer: ReturnType<typeof setTimeout>;
  let amount = $derived(total(cart)),
    count = $derived(Object.values(cart).reduce((a, b) => a + b, 0)),
    product = $derived(products.find((p) => p.id === step)),
    validAddress = $derived(
      !!address.name && !!address.street && !!address.region,
    ),
    filtered = $derived(
      products.filter(
        (p) =>
          p.title.toLowerCase().includes(search.toLowerCase()) &&
          (!subjects.length || subjects.includes(p.subject)) &&
          p.price >= low &&
          p.price <= high,
      ),
    );
  function route() {
    const value = decodeURIComponent(location.hash.slice(1));
    if (value === "content") return;
    clearTimeout(timer);
    pending = false;
    failure = "";
    const allowed = [
      "catalogue",
      "cart",
      ...products.map((p) => p.id),
      ...(count ? ["address"] : []),
      ...(count && validAddress ? ["delivery"] : []),
      ...(count && validAddress && delivery ? ["payment"] : []),
      ...(count && validAddress && delivery && payment ? ["review"] : []),
      ...(receipt ? ["confirmation"] : []),
    ];
    step = allowed.includes(value) ? value : "catalogue";
    if (step === "address") draft = { ...address };
    if (value && value !== step) history.replaceState(null, "", "#" + step);
  }
  function go(value: string) {
    if (location.hash === "#" + value) route();
    else location.hash = value;
  }
  onMount(() => {
    retry = new URLSearchParams(location.search).get("fixture") === "retry";
    route();
    window.addEventListener("hashchange", route);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", route);
    };
  });
  function add(id: string) {
    cart[id] = Math.min(9, (cart[id] ?? 0) + 1);
    receipt = 0;
  }
  function saveAddress() {
    if (
      !draft.name.trim() ||
      !draft.street.trim() ||
      !regions[draft.country].includes(draft.region) ||
      (draft.business && !draft.company.trim())
    )
      return;
    if (draft.country !== address.country || draft.region !== address.region) {
      delivery = "";
      date = "";
    }
    address = { ...draft };
    go("delivery");
  }
  function submit() {
    if (
      pending ||
      step !== "review" ||
      !delivery ||
      !payment ||
      !count ||
      !validAddress
    )
      return;
    pending = true;
    failure = "";
    timer = setTimeout(() => {
      pending = false;
      if (retry && attempts++ === 0) {
        failure = "Order could not be placed. Try again.";
        return;
      }
      receipt = amount + (delivery === "Express" ? 6 : 0);
      cart = {};
      go("confirmation");
    }, 450);
  }
</script>

<Shell
  name="Orbital Print Shop"
  title={product
    ? product.title
    : ({
        catalogue: "Photographic prints",
        cart: "Your cart",
        address: "Delivery address",
        delivery: "Delivery options",
        payment: "Payment",
        review: "Review order",
        confirmation: "Order confirmed",
      }[step] ?? "Print shop")}
  >{#snippet nav()}{#if variant === "menu-navigation"}<MenuButton
        label="Browse prints"
        items={products.map((p) => ({ label: p.title, href: "#" + p.id }))}
      />{:else if ['disclosure-navigation','hybrid-navigation','menubar'].includes(variant)}<a href="#catalogue">Catalogue</a><CatalogueNav hybrid={variant==='hybrid-navigation'} menubar={variant==='menubar'}/>{:else}<a href="#catalogue">Catalogue</a>{/if}<a href="#cart"
      >Cart ({count})</a
    >{/snippet}
  {#if step === "catalogue"}<div class={s.columns}>
      <aside class={s.side}>
        <h2>Filter prints</h2>
        <search aria-label="Catalogue"><label
          >Search prints<input
            type="search"
            bind:this={searchInput}
            bind:value={search}
          /></label
        >
        </search><fieldset>
          <legend>Subject</legend
          >{#each ["Earth", "Lunar"] as subject (subject)}<label
              ><input
                type="checkbox"
                bind:group={subjects}
                value={subject}
              />{subject}</label
            >{/each}
        </fieldset>
        <PriceRange bind:low bind:high />
      </aside>
      <section class={s.panel} aria-label="Catalogue results">
        {#if subjects.length}<LayoutGrid
            label="Selected filters"
            items={subjects.map((key) => ({
              key,
              label: "Remove " + key + " filter",
            }))}
            remove={(key) => (subjects = subjects.filter((x) => x !== key))}
            returnFocus={() => searchInput.focus()}
          />{/if}
        {#if variant === "search-grid"}<LayoutGrid
            label="Print results"
            items={filtered.map((p) => ({
              key: p.id,
              label: p.title,
              href: "#" + p.id,
            }))}
          />{:else}<div class={s.cards}>
            {#each filtered as p (p.id)}<PrintCard product={p} add={()=>add(p.id)}/>{:else}<p>No matching prints</p>{/each}
          </div>{/if}
      </section>
    </div>
  {:else if product}<article class={s.panel}>
      <img
        class={w.cover}
        src={"/" + product.id + ".jpg"}
        alt={product.title}
      />
      <p>{product.credit} · €{product.price}</p>
      <Accordion sections={[{heading:"Print information",text:"20 × 25 cm archival matte paper. Photograph courtesy of NASA."},{heading:"Delivery information",text:"Standard or express delivery in a protective sleeve."}]}/>
<details><summary>Photograph description</summary><p>{product.description}</p></details>
<details><summary>Can I order more than one print?</summary><p>Choose the quantity in your cart before checkout.</p></details>
      <Button primary onclick={() => product && add(product.id)}
        >Add to cart</Button
      >
    </article>
  {:else if step === "cart"}<section class={s.panel}>
      {#each products.filter((p) => cart[p.id]) as p (p.id)}<div class={s.item}>
          <span>{p.title} · €{p.price}</span><label
            >Quantity for {p.title}<input
              type="number"
              min="1"
              max="9"
              value={cart[p.id]}
              onchange={(e) => {
                const n = e.currentTarget.valueAsNumber;
                if (Number.isInteger(n) && n >= 1 && n <= 9) cart[p.id] = n;
                else e.currentTarget.value = String(cart[p.id]);
              }}
            /></label
          ><Button onclick={() => delete cart[p.id]}>Remove {p.title}</Button>
        </div>{:else}<p>Your cart is empty</p>{/each}<strong
        >Total €{amount}</strong
      ><Button primary disabled={!count} onclick={() => go("address")}
        >Checkout</Button
      >
    </section>
  {:else if step === "address"}<form
      class={s.panel}
      aria-label="Address details"
      onsubmit={(e) => {
        e.preventDefault();
        saveAddress();
      }}
    >
      <label>Full name<input required bind:value={draft.name} /></label><label
        >Street address<input required bind:value={draft.street} /></label
      ><label
        >Country<select
          bind:value={draft.country}
          onchange={() => (draft.region = "")}
          >{#each Object.keys(regions) as country (country)}<option
              >{country}</option
            >{/each}</select
        ></label
      >{#if variant === "region-grid"}<RegionLookup
          options={regions[draft.country]}
          country={draft.country}
          bind:value={draft.region}
        />{:else}<label
          >Region<select required bind:value={draft.region}
            ><option value="">Choose a region</option
            >{#each regions[draft.country] as region (region)}<option
                >{region}</option
              >{/each}</select
          ></label
        >{/if}<label
        ><input type="checkbox" bind:checked={draft.business} />Business order</label
      >{#if draft.business}<label
          >Company name<input required bind:value={draft.company} /></label
        >{/if}
      <div class={s.row}>
        <Button
          onclick={() =>
            go(validAddress && delivery && payment ? "review" : "cart")}
          >Discard changes</Button
        ><Button primary type="submit">Continue to delivery</Button>
      </div>
    </form>
  {:else if step === "delivery"}<section class={s.panel}>
      <fieldset>
        <legend>Shipping method</legend
        >{#each ["Standard", "Express"] as opt (opt)}<label
            ><input
              type="radio"
              name="delivery"
              value={opt}
              bind:group={delivery}
            />{opt} · €{opt === "Express" ? 6 : 0}</label
          >{/each}
      </fieldset>
      <DatePicker label="Preferred date" bind:value={date} />
      <div class={s.row}>
        <a href="#address">Back to address</a><Button
          primary
          disabled={!delivery}
          onclick={() => go("payment")}>Continue to payment</Button
        >
      </div>
    </section>
  {:else if step === "payment"}<section class={s.panel}>
      <fieldset>
        <legend>Payment method</legend
        >{#each ["Invoice", "Gift credit"] as opt (opt)}<label
            ><input
              type="radio"
              name="payment"
              value={opt}
              bind:group={payment}
            />{opt}</label
          >{/each}
      </fieldset>
      <div class={s.row}>
        <a href="#delivery">Back to delivery</a><Button
          primary
          disabled={!payment}
          onclick={() => go("review")}>Review order</Button
        >
      </div>
    </section>
  {:else if step === "review"}<section class={s.panel}>
      <h2>{address.name}</h2>
      <p>{address.street}, {address.region}, {address.country}</p>
      <p>{delivery} · {date} · {payment}</p>
      <strong>Total €{amount + (delivery === "Express" ? 6 : 0)}</strong><a
        href="#address">Edit address</a
      ><a href="#payment">Edit payment</a>{#if failure}<p role="alert">
          {failure}
        </p>{/if}
      <p role="status">{pending ? "Placing order…" : ""}</p>
      <Button primary disabled={pending} onclick={submit}
        >{failure ? "Retry order" : "Place order"}</Button
      >
    </section>
  {:else if step === "confirmation"}<section class={s.panel}>
      <h2>Thank you, {address.name}</h2>
      <p>Order total €{receipt}</p>
      <a href="#catalogue">Return to catalogue</a>
    </section>{/if}</Shell
>
