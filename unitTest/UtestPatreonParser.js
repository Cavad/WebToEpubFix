"use strict";

module("UtestPatreonParser");

QUnit.test("fetchChapter_withoutTaggedTitle", async function (assert) {
    let originalFetch = HttpClient.wrapFetch;
    let originalFetchJson = HttpClient.fetchJson;
    try {
        HttpClient.fetchJson = async () => ({json: {data: {attributes: {title: "API", content: null, content_json_string: null}}}});
        let dom = TestUtils.makeDomWithBody("<h1>Chapter title</h1><div class='patreon-post-content'><p>Chapter body</p></div>");
        HttpClient.wrapFetch = async () => ({responseXML: dom});
        let chapter = await new PatreonParser().fetchChapter("https://www.patreon.com/posts/123");
        assert.equal(chapter.querySelector("h1").textContent, "Chapter title");
        assert.equal(chapter.querySelector("p").textContent, "Chapter body");

        dom.querySelector("h1").remove();
        dom.title = "Page title";
        chapter = await new PatreonParser().fetchChapter("https://www.patreon.com/posts/123");
        assert.equal(chapter.querySelector("h1").textContent, "Page title");
        assert.equal(chapter.querySelector("p").textContent, "Chapter body");
    } finally {
        HttpClient.wrapFetch = originalFetch;
        HttpClient.fetchJson = originalFetchJson;
    }
});

function makePatreonFlightDom(chunks) {
    let scripts = chunks.map(c => "<script>self.__next_f.push(" + JSON.stringify([1, c]) + ")</script>").join("");
    return TestUtils.makeDomWithBody(scripts);
}

QUnit.test("findPostAttributes_flightData", function (assert) {
    let contentJson = JSON.stringify({type: "doc", content: [{type: "paragraph", content: [{type: "text", text: "Oracle’s pit {}"}]}]});
    let byteCount = new TextEncoder().encode(contentJson).length.toString(16);
    let envelope = {bootstrapEnvelope: {pageBootstrap: {post: {data: {attributes: {
        title: "Chapter 6", content: null, content_json_string: "$6e"
    }}}}}};
    let dom = makePatreonFlightDom([
        "1:\"$Sreact.fragment\"\n6e:T" + byteCount + ",",
        contentJson + "16:[\"$\",\"$L6d\",null," + JSON.stringify(envelope) + "]\n"
    ]);
    let actual = PatreonParser.findPostAttributes(dom);
    assert.equal(actual.title, "Chapter 6");
    assert.equal(actual.content, null);
    assert.equal(actual.content_json_string, contentJson);
});

QUnit.test("resolveFlightReference", function (assert) {
    assert.equal(PatreonParser.resolveFlightReference("", "plain"), "plain");
    assert.equal(PatreonParser.resolveFlightReference("", "$$escaped"), "$escaped");
    assert.equal(PatreonParser.resolveFlightReference("a:T5,x😀yz", "$a"), "x😀");
    assert.equal(PatreonParser.resolveFlightReference("0:x\nb:T3,’z", "$b"), "’");
});

QUnit.test("postId", function (assert) {
    assert.equal(PatreonParser.postId("https://www.patreon.com/Stormhand01/posts/chapter-232-176269839"), "176269839");
    assert.equal(PatreonParser.postId("https://www.patreon.com/posts/chapter-6-123"), "123");
    assert.equal(PatreonParser.postId("https://www.patreon.com/collection/2086163"), null);
});

QUnit.test("fetchChapter_usesPostApi", async function (assert) {
    let originalFetchJson = HttpClient.fetchJson;
    let requested;
    try {
        HttpClient.fetchJson = async url => {
            requested = new URL(url);
            return {json: {data: {attributes: {
                title: "Chapter 232",
                content: null,
                content_json_string: JSON.stringify({type: "doc", content: [{type: "paragraph", content: [{type: "text", text: "Body"}]}]})
            }}}};
        };
        let chapter = await new PatreonParser().fetchChapter("https://www.patreon.com/Stormhand01/posts/chapter-232-176269839");
        assert.equal(requested.pathname, "/api/posts/176269839");
        assert.equal(chapter.querySelector("h1").textContent, "Chapter 232");
        assert.equal(chapter.querySelector("p").textContent, "Body");
    } finally {
        HttpClient.fetchJson = originalFetchJson;
    }
});

QUnit.test("collectionChapters_useApiOldestFirstAndSkipLocked", async function (assert) {
    let originalFetchJson = HttpClient.fetchJson;
    let post = (id, day, canView) => ({id: String(id), attributes: {
        title: "Chapter " + id, url: "https://www.patreon.com/a/posts/chapter-" + id + "-" + id,
        published_at: "2026-12-" + day + "T00:00:00+00:00", current_user_can_view: canView}});
    let requests = [];
    try {
        HttpClient.fetchJson = async url => {
            let u = new URL(url);
            requests.push(u);
            if (u.pathname === "/api/collection/2086163") {
                return {json: {
                    data: {id: "2086163", attributes: {title: "Dao of Language (English)", thumbnail: {original: "https://c10.patreonusercontent.com/cover.png"}},
                        relationships: {campaign: {data: {id: "15767897", type: "campaign"}}}},
                    included: [{id: "15767897", type: "campaign", attributes: {name: "Stormhand"}}]
                }};
            }
            if (u.searchParams.get("page[cursor]") === null) {
                return {json: {data: [post(4, 18, false), post(3, 17, true)], links: {next: url + "&page[cursor]=2"}}};
            }
            return {json: {data: [post(2, 16, true), post(1, 15, true)]}};
        };
        let dom = new DOMParser().parseFromString("<html><head><base href='https://www.patreon.com/collection/2086163?view=expanded'></head><body><h1>Wrong</h1></body></html>", "text/html");
        let parser = new PatreonParser();
        await parser.loadEpubMetaInfo(dom);
        let chapters = await parser.getChapterUrls(dom);
        assert.deepEqual(chapters.map(c => c.title), ["Chapter 1", "Chapter 2", "Chapter 3"]);
        assert.equal(chapters[0].sourceUrl, "https://www.patreon.com/a/posts/chapter-1-1");
        assert.equal(requests.filter(r => r.pathname === "/api/collection/2086163").length, 1, "Collection info is fetched once");
        assert.equal(requests[1].searchParams.get("filter[campaign_id]"), "15767897");
        assert.equal(parser.extractTitle(dom), "Dao of Language (English)");
        assert.equal(parser.extractAuthor(dom), "Stormhand");
        assert.equal(parser.findCoverImageUrl(dom), "https://c10.patreonusercontent.com/cover.png");
    } finally {
        HttpClient.fetchJson = originalFetchJson;
    }
});
