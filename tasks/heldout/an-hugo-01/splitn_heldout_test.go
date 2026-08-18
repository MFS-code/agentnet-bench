package strings

import (
	"reflect"
	"testing"

	"github.com/gohugoio/hugo/tpl/internal"
)

func TestHeldOutSplitN(t *testing.T) {
	ns := New(nil)

	for _, test := range []struct {
		input     any
		delimiter string
		n         int
		want      []string
	}{
		{"a,b,c,d", ",", 2, []string{"a", "b,c,d"}},
		{"a,b,c,d", ",", 3, []string{"a", "b", "c,d"}},
		{"a,b,c,d", ",", 0, nil},
		{12321, "2", -1, []string{"1", "3", "1"}},
	} {
		got, err := ns.SplitN(test.input, test.delimiter, test.n)
		if err != nil {
			t.Fatalf("SplitN(%v, %q, %d) returned error: %v", test.input, test.delimiter, test.n, err)
		}
		if !reflect.DeepEqual(got, test.want) {
			t.Fatalf("SplitN(%v, %q, %d) = %#v, want %#v", test.input, test.delimiter, test.n, got, test.want)
		}
	}

	if _, err := ns.SplitN(tstNoStringer{}, ",", 2); err == nil {
		t.Fatal("SplitN accepted a value that cannot convert to string")
	}

	var found bool
	for _, factory := range internal.TemplateFuncsNamespaceRegistry {
		templateNamespace := factory(nil)
		if templateNamespace.Name != "strings" {
			continue
		}
		mapping, ok := templateNamespace.MethodMappings["SplitN"]
		if !ok {
			t.Fatal("strings namespace does not register SplitN")
		}
		if !reflect.DeepEqual(mapping.Aliases, []string{"splitn"}) {
			t.Fatalf("SplitN aliases = %#v, want []string{\"splitn\"}", mapping.Aliases)
		}
		found = true
	}
	if !found {
		t.Fatal("strings template namespace is not registered")
	}
}
